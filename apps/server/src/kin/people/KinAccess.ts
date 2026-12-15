import {
  KinChatError,
  KinHandoverThing,
  KinPersonAccess,
  kinAccessAllows,
  type KinRpcAccess,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { typedSql } from "../chat/keySent.ts";
import { heldHandovers } from "./handoverRows.ts";

// The one owner-level rule: `kin_people.access` is owner or co_owner; a row with none set yet is
// the owner when it owns a lead, as before kinds were stored. Read per request; no agent writes it.

/** SQL over a trusted row alias, for `sql.literal`: the row's kind, unset read as above. */
export const accessSql = (p: string) =>
  `COALESCE(${p}.access, CASE WHEN EXISTS (SELECT 1 FROM kin_leads al
    JOIN kin_agents aa ON aa.org_id = al.org_id AND aa.agent_id = al.agent_id
    WHERE al.org_id = ${p}.org_id AND aa.owner_person_id = ${p}.person_id) THEN 'owner'
    ELSE 'member' END)`;

/** SQL over a trusted row alias, for `sql.literal`: whether the row is owner-level. */
export const isOwnerLevelSql = (p: string) => `${accessSql(p)} IN ('owner', 'co_owner')`;

/** SQL over trusted column names, for `sql.literal`: `person` is an owner-level person of `org`. */
export const ownerLevelSql = (org: string, person: string) =>
  `EXISTS (SELECT 1 FROM kin_people ol WHERE ol.org_id = ${org} AND ol.person_id = ${person}
    AND ${isOwnerLevelSql("ol")})`;

const HANDOVER_SWITCHES = { money: "sees_money", clients: "sees_clients" } as const;
const isHandoverSwitch = (thing: KinHandoverThing): thing is keyof typeof HANDOVER_SWITCHES =>
  thing in HANDOVER_SWITCHES;
const isHandoverThing = Schema.is(KinHandoverThing);

/**
 * SQL over trusted column names, for `sql.literal`: `person` of `org` holds `thing` now. `scope` is
 * a trusted SQL expression for the item (a shared mailbox's connection id); left out, any counts.
 */
export const holdsSql = (org: string, person: string, thing: KinHandoverThing, scope?: string) => {
  // `thing` is checked against the list so no caller's text reaches the SQL.
  if (!isHandoverThing(thing)) throw new Error(`not a handover: ${String(thing)}`);
  const held = isHandoverSwitch(thing)
    ? `EXISTS (SELECT 1 FROM kin_people hp WHERE hp.org_id = ${org} AND hp.person_id = ${person}
        AND hp.removed_at IS NULL AND hp.${HANDOVER_SWITCHES[thing]} = 1)`
    : `EXISTS (SELECT 1 FROM kin_handovers h JOIN kin_people hp ON hp.org_id = h.org_id
        AND hp.person_id = h.person_id AND hp.removed_at IS NULL
        WHERE h.org_id = ${org} AND h.person_id = ${person} AND h.thing = '${thing}'
        ${scope === undefined ? "" : `AND h.scope = ${scope}`})`;
  return `(${ownerLevelSql(org, person)} OR ${held})`;
};

/**
 * `person` is owner level now and still in `chat`: the one test for someone's own words in a
 * chat, for their place in an agent's queue, adding to a running turn, a chat only teammates
 * read, and whose budget the turn spends. Owning the agent or a chat's role never counts.
 */
export const ownerInChatSql = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId | Statement.Fragment,
  chat: Statement.Fragment,
  person: Statement.Fragment,
) => sql`EXISTS (SELECT 1 FROM kin_chat_members oc WHERE oc.org_id = ${orgId}
    AND oc.chat_id = ${chat} AND oc.principal_kind = 'person' AND oc.person_id = ${person}
    AND oc.left_at IS NULL AND ${sql.literal(ownerLevelSql("oc.org_id", "oc.person_id"))})`;

/**
 * SQL over a trusted `kin_chat_members` alias: the owner level made and runs this group, its
 * `owner` member owner level now. Only "did the owner level place this" asks it (the dream, an
 * agent's level); whether a person is owner level is their level now, never a chat role.
 */
export const ownerSideSql = (member: string) =>
  `(${member}.role = 'owner' AND ${member}.principal_kind = 'person' AND ${ownerLevelSql(`${member}.org_id`, `${member}.person_id`)})`;

/** SQL over trusted column names, for `sql.literal`: `person` is the company's owner now. */
export const companyOwnerSql = (org: string, person: string) =>
  `EXISTS (SELECT 1 FROM kin_people co WHERE co.org_id = ${org} AND co.person_id = ${person}
    AND ${accessSql("co")} = 'owner')`;

const decodeAccess = Schema.decodeUnknownOption(KinPersonAccess);

export const accessOf = Effect.fn("KinAccess.accessOf")(
  function* (orgId: KinOrgId, personId: KinPersonId) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ access: string }>`SELECT ${sql.literal(accessSql("p"))} AS access
      FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
      ORDER BY p.person_id`;
    return row === undefined ? undefined : Option.getOrUndefined(decodeAccess(row.access));
  },
  Effect.mapError(toPersistenceSqlError("KinAccess.accessOf")),
);

/** Role only: the caller must already be authenticated as this person. */
export const mayDo = Effect.fn("KinAccess.mayDo")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  level: KinRpcAccess,
) {
  const kind = yield* accessOf(orgId, personId);
  const held =
    kind === "member" && level.startsWith("handover:")
      ? yield* heldHandovers(orgId, personId)
      : undefined;
  return kinAccessAllows(kind, level, held);
});

export const ownerLevel = Effect.fn("KinAccess.ownerLevel")(
  (orgId: KinOrgId, personId: KinPersonId) => mayDo(orgId, personId, "owner_level"),
);

export const mayActForAgentOwner = Effect.fn("KinAccess.mayActForAgentOwner")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  agentOwner: KinPersonId | undefined,
) {
  return (
    agentOwner !== undefined &&
    (yield* ownerLevel(orgId, personId)) &&
    (personId === agentOwner || (yield* ownerLevel(orgId, agentOwner)))
  );
});

/**
 * Whether an owner-level person asked this turn in person: every event that woke it is their own
 * message or card tap, passed on by no agent, their own act on a task (`OWN_TASK_ACT`), or their
 * Keep of a suggestion that gave it the task (`KEPT_BY_HAND`). Only
 * this makes what an agent writes kept (`KinRecords`); `askedBy` keeps naming who asked.
 */
export const ownerLevelAsked = Effect.fn("KinAccess.ownerLevelAsked")(function* (
  orgId: KinOrgId,
  agentId: string,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ direct: number }>`SELECT COALESCE(
      (e.tag IN ('chat.message', 'widget.action') AND json_extract(e.json, '$.origin') IS NULL
        AND m.chat_id = json_extract(e.json, '$.chatId') AND ${sql.literal(typedSql("m"))}
        AND ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))})
      OR (e.tag = 'record.changed' AND ${sql.literal(OWN_TASK_ACT)})
      OR (e.tag = 'record.changed' AND ${sql.literal(KEPT_BY_HAND)}), 0) AS direct
    FROM kin_events e
    JOIN kin_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
    LEFT JOIN kin_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.wakeup_id = ${wakeupId}
    ORDER BY e.event_id`;
  return rows.length > 0 && rows.every((row) => row.direct === 1);
});

/**
 * Whether no person started this turn: every event that woke it is a pulse Kin queued by itself
 * (a fact, a head start, a follow-up draft), never a check-in the owner scheduled. Such a turn
 * prepares; the sinks below refuse what would commit money or post outside (`refuseKinOwn`).
 */
export const kinOwnTurn = Effect.fn("KinAccess.kinOwnTurn")(
  function* (orgId: KinOrgId, agentId: string, wakeupId: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ own: number }>`SELECT (e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NULL) AS own
    FROM kin_events e
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.wakeup_id = ${wakeupId}
    ORDER BY e.event_id`;
    return rows.length > 0 && rows.every((row) => row.own === 1);
  },
  Effect.mapError(toPersistenceSqlError("KinAccess.kinOwnTurn")),
);

/** What a sink answers an agent in a turn no person started (`kinOwnTurn`). */
export const KIN_OWN_REFUSAL = {
  number:
    "No person started this turn, so Avalon Flow issues and voids nothing in it: leave the entry ready and tell the owner it waits on them.",
  payment:
    "No person started this turn, so Avalon Flow records and takes back no payment in it: tell the owner what you found and leave the payment to them.",
  review:
    "No person started this turn, so Avalon Flow posts no review in it: send the review to the owner with kin_send and leave posting it to them.",
} as const;

/** Refuses an agent's write in a turn no person started; anyone else's passes. */
export const refuseKinOwn = Effect.fn("KinAccess.refuseKinOwn")(function* (
  orgId: KinOrgId,
  writer: {
    readonly actor: { readonly _tag: string; readonly agentId?: string };
    readonly wakeupId?: string | undefined;
  },
  message: string,
) {
  if (writer.actor._tag !== "agent" || writer.actor.agentId === undefined) return;
  if (writer.wakeupId === undefined) return;
  if (yield* kinOwnTurn(orgId, writer.actor.agentId, writer.wakeupId))
    return yield* new KinChatError({ reason: "not_allowed", message });
});

/**
 * Who may ask in person through a task event `e` of agent `a`: anyone owner-level, as their chat
 * message does. Only the agent's own owner's event comes with no origin chat.
 */
const TASK_ASKER = ownerLevelSql("e.org_id", "json_extract(e.json, '$.provenance.personId')");
/**
 * A task event that is its giver's own words to this agent, by their own hand: their comment, or
 * their giving it when they typed it in Tasks (`owner:` key; not a card's Yes, an import or a coding
 * agent) and every title and notes change to now, which the prompt shows, was theirs in the app.
 * From another chat, only their own direct chat with it.
 */
const OWN_TASK_ACT = `json_extract(e.json, '$.provenance._tag') = 'human' AND ${TASK_ASKER}
  AND ((json_extract(e.json, '$.origin') IS NULL
      AND json_extract(e.json, '$.provenance.personId') = a.owner_person_id) OR (
    json_extract(e.json, '$.origin.personId') = json_extract(e.json, '$.provenance.personId')
    AND EXISTS (SELECT 1 FROM kin_chats oc WHERE oc.org_id = e.org_id
      AND oc.chat_id = json_extract(e.json, '$.origin.chatId') AND oc.kind = 'direct'
      AND oc.archived_at IS NULL
      AND oc.direct_key = json_extract(e.json, '$.provenance.personId') || ':' || e.agent_id)))
  AND CASE json_extract(e.json, '$.reason')
    WHEN 'commented' THEN EXISTS (SELECT 1 FROM kin_record_comments oc
      WHERE oc.org_id = e.org_id AND oc.record_id = json_extract(e.json, '$.recordId')
        AND oc.seq = json_extract(e.json, '$.seq') AND oc.author_kind = 'person'
        AND oc.author_id = json_extract(e.json, '$.provenance.personId')
        AND oc.coding_agent_key IS NULL AND oc.removed_at IS NULL)
    WHEN 'assigned' THEN EXISTS (SELECT 1 FROM kin_records orr, kin_record_changes og
      WHERE orr.org_id = e.org_id AND orr.record_id = json_extract(e.json, '$.recordId')
        AND orr.created_by_kind = 'person'
        AND orr.created_by_id = json_extract(e.json, '$.provenance.personId')
        AND orr.origin_key LIKE 'owner:%'
        AND og.org_id = orr.org_id AND og.record_id = orr.record_id
        AND og.seq = json_extract(e.json, '$.seq') AND og.actor_kind = 'person'
        AND og.actor_id = orr.created_by_id AND og.coding_agent_key IS NULL
        AND EXISTS (SELECT 1 FROM json_each(og.fields_json) f
          WHERE json_extract(f.value, '$.field') = 'owner'
            AND json_extract(f.value, '$.to') = 'agent:' || e.agent_id)
        AND NOT EXISTS (SELECT 1 FROM kin_record_changes ow, json_each(ow.fields_json) wf
          WHERE ow.org_id = orr.org_id AND ow.record_id = orr.record_id
            AND json_extract(wf.value, '$.field') IN ('title', 'notes')
            AND (ow.actor_kind <> 'person' OR ow.actor_id IS NOT orr.created_by_id
              OR ow.via <> 'owner' OR ow.coding_agent_key IS NOT NULL)))
    ELSE 0 END`;

/**
 * A task event that an owner-level person's own Keep in the app gave this agent: their tap on a
 * suggestion through the app (`via` owner), not an agent's tool call, a coding agent's key, a turn
 * Kin carried out for them, or a timed default (a system change). Reported in its owner's chat.
 */
const KEPT_BY_HAND = `json_extract(e.json, '$.reason') = 'assigned'
  AND json_extract(e.json, '$.origin') IS NULL
  AND EXISTS (SELECT 1 FROM kin_record_changes ok, json_each(ok.fields_json) kf
    WHERE ok.org_id = e.org_id AND ok.record_id = json_extract(e.json, '$.recordId')
      AND ok.seq = json_extract(e.json, '$.seq') AND ok.actor_kind = 'person'
      AND ok.via = 'owner' AND ok.coding_agent_key IS NULL AND ok.wakeup_id IS NULL
      AND ${ownerLevelSql("ok.org_id", "ok.actor_id")}
      AND json_extract(kf.value, '$.field') = 'confirmed'
      AND json_extract(kf.value, '$.to') = 'true')`;

/** The org's owner-level people. */
export const ownerLevelPeople = Effect.fn("KinAccess.ownerLevelPeople")(function* (
  orgId: KinOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM kin_people p WHERE p.org_id = ${orgId}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY p.person_id`;
  return new Set(rows.map((row) => row.personId));
});

/** Who is the company's owner now (`access = 'owner'`), as a set of person ids. */
export const companyOwnerPeople = Effect.fn("KinAccess.companyOwnerPeople")(function* (
  orgId: KinOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM kin_people p WHERE p.org_id = ${orgId}
      AND ${sql.literal(companyOwnerSql("p.org_id", "p.person_id"))}
    ORDER BY p.person_id`;
  return new Set(rows.map((row) => row.personId));
});

/** May act as owner here: the owner himself or anyone owner-level. Authority checks ask this. */
export const mayActAsOwner = Effect.fn("KinAccess.mayActAsOwner")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  owner: { readonly personId: string },
) {
  return isOwnerHimself(owner, personId) || (yield* ownerLevel(orgId, personId));
});

export const requireOwnerLevel = Effect.fn("KinAccess.requireOwnerLevel")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  owner: { readonly personId: string },
  refusal: KinChatError,
) {
  if (!(yield* mayActAsOwner(orgId, personId, owner))) return yield* refusal;
});

/**
 * The owner himself, never a co-owner. Only for what is his alone: his private chats and own
 * leads, statement notices, and managing co-owners.
 */
export const isOwnerHimself = (
  owner: { readonly personId: string },
  personId: string | null | undefined,
) => owner.personId === personId;

/** Whether this person owns this agent (`kin_agents.owner_person_id`). */
export const ownsAgent = (
  agent: { readonly ownerPersonId: string },
  personId: string | null | undefined,
) => agent.ownerPersonId === personId;
