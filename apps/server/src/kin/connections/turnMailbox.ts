import { KinAgentId, KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
import { KinResearchHelper } from "../lead/helperTurn.ts";
import { holds } from "../people/handoverRows.ts";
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
 * this agent. A turn that gains a reader loses it at the next call; an aborted turn has none.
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
  if (chats.length !== 1) return null;
  const own = yield* sql`SELECT 1 FROM kin_chats WHERE org_id = ${turn.orgId}
    AND chat_id = ${chats[0]!.chatId} AND kind = 'direct' AND archived_at IS NULL
    AND direct_key = ${directKey(person, turn.agentId)} LIMIT 1`;
  return own.length === 1 ? person : null;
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
 * Which mailboxes a helper may open for the people a turn is for, beside what the turn reaches
 * (`turnMailboxes`): an asker's own only in a turn that is theirs alone, and a company mailbox
 * every asker holds (an owner or co-owner holds all, a teammate the ones handed to them), in a
 * group or the Team room too. `held`: the company mailboxes only that opens.
 */
export const helperMailboxes = Effect.fn("KinConnections.helperMailboxes")(function* (turn: Turn) {
  const reach = yield* turnMailboxes(turn);
  const opened = { ...reach, held: new Set<string>() as ReadonlySet<string> };
  if (reach.company || (yield* aborted(turn))) return opened;
  if ((yield* outsideTriage(turn)) !== undefined || (yield* outsideReview(turn)) !== undefined)
    return opened;
  const askers = [...((yield* peopleBehind(turn))?.askers ?? [])];
  if (askers.length === 0) return opened;
  const reached = new Set(reach.rows.map((row) => row.connectionId));
  const held: Array<ConnectionRow> = [];
  for (const row of yield* liveConnections(turn.orgId)) {
    if (row.kind !== "builtin" || reached.has(row.connectionId)) continue;
    // A hold that can't be read is not held.
    const all = yield* Effect.forEach(askers, (person) =>
      holds(turn.orgId, person, "mailbox", row.connectionId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Kin couldn't read who holds a mailbox", { cause }).pipe(
            Effect.as(false),
          ),
        ),
      ),
    );
    if (all.every(Boolean)) held.push(row);
  }
  return {
    ...reach,
    rows: [...reach.rows, ...held],
    held: new Set(held.map((row) => row.connectionId)),
  };
});

/** The connections a call may use: a helper's are `helperMailboxes`, any other's `turnMailboxes`. */
export const connectionsFor = Effect.fn("KinConnections.connectionsFor")(function* (turn: Turn) {
  if (Option.isSome(yield* Effect.serviceOption(KinResearchHelper)))
    return yield* helperMailboxes(turn);
  return { ...(yield* turnMailboxes(turn)), held: new Set<string>() as ReadonlySet<string> };
});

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
