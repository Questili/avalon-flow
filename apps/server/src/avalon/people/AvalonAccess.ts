import {
  AvalonChatError,
  AvalonPersonAccess,
  avalonAccessAllows,
  type AvalonRpcAccess,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { typedSql } from "../chat/keySent.ts";
import { heldHandovers } from "./handoverRows.ts";

// The one owner-level rule: `avalon_people.access` is owner or co_owner; a row with none set yet is
// the owner when it owns a lead, as before kinds were stored. Read per request; no agent writes it.

/** SQL over a trusted row alias, for `sql.literal`: the row's kind, unset read as above. */
export const accessSql = (p: string) =>
  `COALESCE(${p}.access, CASE WHEN EXISTS (SELECT 1 FROM avalon_leads al
    JOIN avalon_agents aa ON aa.org_id = al.org_id AND aa.agent_id = al.agent_id
    WHERE al.org_id = ${p}.org_id AND aa.owner_person_id = ${p}.person_id) THEN 'owner'
    ELSE 'member' END)`;

/** SQL over a trusted row alias, for `sql.literal`: whether the row is owner-level. */
export const isOwnerLevelSql = (p: string) => `${accessSql(p)} IN ('owner', 'co_owner')`;

/** SQL over trusted column names, for `sql.literal`: `person` is an owner-level person of `org`. */
export const ownerLevelSql = (org: string, person: string) =>
  `EXISTS (SELECT 1 FROM avalon_people ol WHERE ol.org_id = ${org} AND ol.person_id = ${person}
    AND ${isOwnerLevelSql("ol")})`;

/**
 * `person` is owner level now and still in `chat`: the one test for someone's own words in a
 * chat, for their place in an agent's queue, adding to a running turn, a chat only teammates
 * read, and whose budget the turn spends. Owning the agent or a chat's role never counts.
 */
export const ownerInChatSql = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId | Statement.Fragment,
  chat: Statement.Fragment,
  person: Statement.Fragment,
) => sql`EXISTS (SELECT 1 FROM avalon_chat_members oc WHERE oc.org_id = ${orgId}
    AND oc.chat_id = ${chat} AND oc.principal_kind = 'person' AND oc.person_id = ${person}
    AND oc.left_at IS NULL AND ${sql.literal(ownerLevelSql("oc.org_id", "oc.person_id"))})`;

/**
 * SQL over a trusted `avalon_chat_members` alias: the owner level made and runs this group, its
 * `owner` member owner level now. Only "did the owner level place this" asks it (the dream, an
 * agent's level); whether a person is owner level is their level now, never a chat role.
 */
export const ownerSideSql = (member: string) =>
  `(${member}.role = 'owner' AND ${member}.principal_kind = 'person' AND ${ownerLevelSql(`${member}.org_id`, `${member}.person_id`)})`;

/** SQL over trusted column names, for `sql.literal`: `person` is the company's owner now. */
export const companyOwnerSql = (org: string, person: string) =>
  `EXISTS (SELECT 1 FROM avalon_people co WHERE co.org_id = ${org} AND co.person_id = ${person}
    AND ${accessSql("co")} = 'owner')`;

const decodeAccess = Schema.decodeUnknownOption(AvalonPersonAccess);

export const accessOf = Effect.fn("AvalonAccess.accessOf")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ access: string }>`SELECT ${sql.literal(accessSql("p"))} AS access
      FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
      ORDER BY p.person_id`;
    return row === undefined ? undefined : Option.getOrUndefined(decodeAccess(row.access));
  },
  Effect.mapError(toPersistenceSqlError("AvalonAccess.accessOf")),
);

/** Role only: the caller must already be authenticated as this person. */
const mayDo = Effect.fn("AvalonAccess.mayDo")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  level: AvalonRpcAccess,
) {
  const kind = yield* accessOf(orgId, personId);
  const held =
    kind === "member" && level.startsWith("handover:")
      ? yield* heldHandovers(orgId, personId)
      : undefined;
  return avalonAccessAllows(kind, level, held);
});

export const ownerLevel = Effect.fn("AvalonAccess.ownerLevel")(
  (orgId: AvalonOrgId, personId: AvalonPersonId) => mayDo(orgId, personId, "owner_level"),
);

export const mayActForAgentOwner = Effect.fn("AvalonAccess.mayActForAgentOwner")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  agentOwner: AvalonPersonId | undefined,
) {
  return (
    agentOwner !== undefined &&
    (yield* ownerLevel(orgId, personId)) &&
    (personId === agentOwner || (yield* ownerLevel(orgId, agentOwner)))
  );
});

/**
 * Whether an owner-level person asked this turn in person: every event that woke it is their own
 * message or card tap, passed on by no agent. `askedBy` keeps naming who asked.
 */
export const ownerLevelAsked = Effect.fn("AvalonAccess.ownerLevelAsked")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ direct: number }>`SELECT COALESCE(
      (e.tag IN ('chat.message', 'widget.action') AND json_extract(e.json, '$.origin') IS NULL
        AND m.chat_id = json_extract(e.json, '$.chatId') AND ${sql.literal(typedSql("m"))}
        AND ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))}), 0) AS direct
    FROM avalon_events e
    JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.wakeup_id = ${wakeupId}
    ORDER BY e.event_id`;
  return rows.length > 0 && rows.every((row) => row.direct === 1);
});

/**
 * Whether no person started this turn: every event that woke it is a pulse Avalon queued by itself
 * (a fact, a head start, a follow-up draft), never a check-in the owner scheduled. Such a turn
 * prepares; the sinks below refuse what would commit money or post outside (`refuseAvalonOwn`).
 */
export const avalonOwnTurn = Effect.fn("AvalonAccess.avalonOwnTurn")(
  function* (orgId: AvalonOrgId, agentId: string, wakeupId: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ own: number }>`SELECT (e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NULL) AS own
    FROM avalon_events e
    WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.wakeup_id = ${wakeupId}
    ORDER BY e.event_id`;
    return rows.length > 0 && rows.every((row) => row.own === 1);
  },
  Effect.mapError(toPersistenceSqlError("AvalonAccess.avalonOwnTurn")),
);

/** What a sink answers an agent in a turn no person started (`avalonOwnTurn`). */
export const AVALON_OWN_REFUSAL = {
  number:
    "No person started this turn, so Avalon Flow issues and voids nothing in it: leave the entry ready and tell the owner it waits on them.",
  payment:
    "No person started this turn, so Avalon Flow records and takes back no payment in it: tell the owner what you found and leave the payment to them.",
  review:
    "No person started this turn, so Avalon Flow posts no review in it: send the review to the owner with avalon_send and leave posting it to them.",
} as const;

/** Refuses an agent's write in a turn no person started; anyone else's passes. */
export const refuseAvalonOwn = Effect.fn("AvalonAccess.refuseAvalonOwn")(function* (
  orgId: AvalonOrgId,
  writer: {
    readonly actor: { readonly _tag: string; readonly agentId?: string };
    readonly wakeupId?: string | undefined;
  },
  message: string,
) {
  if (writer.actor._tag !== "agent" || writer.actor.agentId === undefined) return;
  if (writer.wakeupId === undefined) return;
  if (yield* avalonOwnTurn(orgId, writer.actor.agentId, writer.wakeupId))
    return yield* new AvalonChatError({ reason: "not_allowed", message });
});

/** The org's owner-level people. */
export const ownerLevelPeople = Effect.fn("AvalonAccess.ownerLevelPeople")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
    FROM avalon_people p WHERE p.org_id = ${orgId}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY p.person_id`;
  return new Set(rows.map((row) => row.personId));
});

export const requireOwnerLevel = Effect.fn("AvalonAccess.requireOwnerLevel")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  refusal: AvalonChatError,
) {
  if (!(yield* ownerLevel(orgId, personId))) return yield* refusal;
});

/** The host sign-in identity, never a rank check. */
export const isOwnerHimself = (
  owner: { readonly personId: string },
  personId: string | null | undefined,
) => owner.personId === personId;

/** Whether this person owns this agent (`avalon_agents.owner_person_id`). */
export const ownsAgent = (
  agent: { readonly ownerPersonId: string },
  personId: string | null | undefined,
) => agent.ownerPersonId === personId;
