import { KinAgentId, KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  aborted,
  CHAT_ANSWER_TAGS,
  effectiveAudience,
  peopleBehind,
  turnAskerIsOwnerLevel,
} from "../lead/Audience.ts";
import { outsideReview } from "../lead/outsideReview.ts";
import { outsideTriage } from "../lead/outsideTriage.ts";
import { directKey } from "../lead/LeadAccess.ts";
import {
  connectionAllowsTeammates,
  liveConnections,
  personConnections,
  type ConnectionRow,
} from "./ConnectionRows.ts";

type Turn = {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
};

/**
 * The one person a turn is for, when it may use their own mailbox: everyone who reads or asked
 * is that one person, and every chat it answers or was asked from is their own direct chat with
 * an agent. A turn that gains a reader loses it at the next call; an aborted turn has none.
 * An owner-level person's turn must also be owner-only, as their company mailbox needs.
 */
export const mailboxPerson = Effect.fn("KinConnections.mailboxPerson")(function* (turn: Turn) {
  if (yield* aborted(turn)) return null;
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return null;
  const people = [...new Set([...behind.readers, ...behind.askers])];
  if (people.length !== 1) return null;
  const person = KinPersonId.make(people[0]!);
  if (behind.level.has(person) && (yield* effectiveAudience(turn)) !== "owner_only") return null;
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* sql<{ chatId: string }>`SELECT DISTINCT chat_id AS "chatId" FROM (
      SELECT CASE WHEN tag IN ${sql.in(CHAT_ANSWER_TAGS)} THEN json_extract(json, '$.chatId') END
        AS chat_id FROM kin_events
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      UNION ALL SELECT json_extract(json, '$.origin.chatId') FROM kin_events
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      UNION ALL SELECT owner_chat_id FROM kin_leads
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND NOT EXISTS (
        SELECT 1 FROM kin_events WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId}
          AND wakeup_id = ${turn.wakeupId} AND tag IN ${sql.in(CHAT_ANSWER_TAGS)}
          AND json_extract(json, '$.chatId') IS NOT NULL))
    WHERE chat_id IS NOT NULL ORDER BY chat_id`;
  if (chats.length === 0) return null;
  // Each chat their own direct one with an agent: a batch, or one agent passing on for them.
  const own = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM kin_chats c
    JOIN kin_agents a ON a.org_id = c.org_id AND c.direct_key = ${person} || ':' || a.agent_id
    WHERE c.org_id = ${turn.orgId} AND c.chat_id IN ${sql.in(chats.map((chat) => chat.chatId))}
      AND c.kind = 'direct' AND c.archived_at IS NULL
    ORDER BY c.chat_id`;
  return own.length === chats.length ? person : null;
});

/**
 * Which connections a turn may use, by stored rows alone; every connection tool goes through it.
 * Company mailboxes, and any connection closed to teammates, only where the owner level alone reads,
 * whoever asked: a shared turn can't tell an owner's new ask from a teammate's earlier one. A
 * person's own only in a turn that is theirs alone (`mailboxPerson`).
 */
export const turnMailboxes = Effect.fn("KinConnections.turnMailboxes")(function* (turn: Turn) {
  if (yield* aborted(turn))
    return { company: false, person: null, alone: null, rows: [] as ReadonlyArray<ConnectionRow> };
  const company = (yield* effectiveAudience(turn)) === "owner_only";
  const person = yield* mailboxPerson(turn);
  const own: ReadonlyArray<ConnectionRow> =
    person === null ? [] : yield* personConnections(turn.orgId, person);
  const outside =
    !company &&
    ((yield* outsideTriage(turn)) !== undefined || (yield* outsideReview(turn)) !== undefined);
  const live: ReadonlyArray<ConnectionRow> = outside ? [] : yield* liveConnections(turn.orgId);
  const companyRows = live.filter((row) =>
    row.kind === "builtin" ? company : company || connectionAllowsTeammates(row),
  );
  const rows: ReadonlyArray<ConnectionRow> = [...own, ...companyRows];
  // `alone`: the turn is one person's, mailbox or not; `person`: theirs is connected.
  return { company, person: own.length === 0 ? null : person, alone: person, rows };
});

/**
 * Why a person's own mailbox named by id or address can't be read in this turn, so the agent says
 * whose it is and the way forward; undefined for any other name.
 */
export const ownMailboxOutOfTurn = Effect.fn("KinConnections.ownMailboxOutOfTurn")(function* (
  turn: Turn,
  name: string,
  reached: ReadonlyArray<ConnectionRow>,
) {
  const sql = yield* SqlClient.SqlClient;
  const wanted = name.trim().toLowerCase();
  const [row] = yield* sql<{ connectionId: string; personId: string; owner: string }>`
    SELECT k.connection_id AS "connectionId", k.person_id AS "personId", p.display_name AS owner
    FROM kin_connections k JOIN kin_people p ON p.org_id = k.org_id AND p.person_id = k.person_id
      AND p.removed_at IS NULL
    WHERE k.org_id = ${turn.orgId} AND k.removed_at IS NULL AND k.person_id IS NOT NULL
      AND k.kind = 'builtin' AND (k.connection_id = ${name.trim()} OR lower(k.account_label) = ${wanted}
        OR lower(k.label) = ${wanted})
    ORDER BY k.connection_id LIMIT 1`;
  if (row === undefined || reached.some((one) => one.connectionId === row.connectionId))
    return undefined;
  const askers = (yield* peopleBehind(turn))?.askers ?? new Set<string>();
  return askers.size === 1 && askers.has(KinPersonId.make(row.personId))
    ? OWN_MAILBOX_NOT_HERE(row.owner)
    : SOMEONE_ELSES_MAILBOX(row.owner);
});

/** A note when someone who asked in this turn has an own mailbox it can't read. */
export const ownMailboxesOutOfTurn = Effect.fn("KinConnections.ownMailboxesOutOfTurn")(function* (
  turn: Turn,
  reached: ReadonlyArray<ConnectionRow>,
) {
  const askers = [...((yield* peopleBehind(turn))?.askers ?? [])];
  if (askers.length === 0) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ connectionId: string }>`SELECT connection_id AS "connectionId"
    FROM kin_connections WHERE org_id = ${turn.orgId} AND removed_at IS NULL
      AND person_id IN ${sql.in(askers)} AND kind = 'builtin'
    ORDER BY connection_id`;
  return rows.some((row) => !reached.some((one) => one.connectionId === row.connectionId))
    ? OWN_MAILBOXES_ELSEWHERE
    : undefined;
});

export const OWN_MAILBOX_NOT_HERE = (owner: string) =>
  `That mailbox is ${owner}'s own. It is read only when ${owner} asks in their own chat with an agent and nobody else is in the turn; this turn isn't that. Nothing was read. Tell them in one line to ask in their own chat with you.`;
export const SOMEONE_ELSES_MAILBOX = (owner: string) =>
  `That mailbox is ${owner}'s own. Only ${owner} can ask an agent to read it, in their own chat. Nothing was read.`;
export const OWN_MAILBOXES_ELSEWHERE =
  "Own mailboxes of whoever asked here aren't read in this turn: someone else asked or reads here. Each is read when its person asks in their own chat with an agent and nobody else is in the turn; say so if asked about one.";

/** Names no connection, so a teammate reading the chat learns none's name. */
export const CLOSED_TO_TEAMMATES_UNNAMED =
  "Connected services are closed to teammates here, so none is used in chats teammates can read. Ask in your own chat.";

/**
 * Why an owner-level asker's turn others read reaches no connection, when that is because the
 * company's only one is closed to teammates (`turnMailboxes` drops it), without its name. A named
 * one is answered as a name that matches nothing: a guess there confirms no connection exists.
 */
export const closedToTeammates = Effect.fn("KinConnections.closedToTeammates")(function* (
  turn: Turn,
) {
  if ((yield* effectiveAudience(turn)) === "owner_only" || !(yield* turnAskerIsOwnerLevel(turn)))
    return undefined;
  const live = yield* liveConnections(turn.orgId);
  const closed = (row: ConnectionRow | undefined) =>
    row !== undefined && row.kind === "remote" && !connectionAllowsTeammates(row) ? row : undefined;
  if (live.length !== 1 || (yield* turnMailboxes(turn)).rows.length > 0) return undefined;
  return closed(live[0]) === undefined ? undefined : CLOSED_TO_TEAMMATES_UNNAMED;
});

/** Whether `chatId` is `personId`'s own direct chat with `agentId`: where their mail card may go. */
export const ownDirectChat = Effect.fn("KinConnections.ownDirectChat")(function* (
  orgId: KinOrgId,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_chats WHERE org_id = ${orgId} AND chat_id = ${chatId}
    AND kind = 'direct' AND archived_at IS NULL
    AND direct_key = ${directKey(KinPersonId.make(personId), KinAgentId.make(agentId))} LIMIT 1`;
  return rows.length === 1;
});
