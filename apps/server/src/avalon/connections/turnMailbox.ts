import { AvalonAgentId, AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { avalonIsOwnerClientService } from "@t3tools/contracts/avalonConnections";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import {
  aborted,
  CHAT_ANSWER_TAGS,
  effectiveAudience,
  peopleBehind,
  turnAmong,
  turnAskerIsOwnerLevel,
  turnHolds,
} from "../lead/Audience.ts";
import { outsideReview } from "../lead/outsideReview.ts";
import { outsideTriage } from "../lead/outsideTriage.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { helperAsker, AvalonResearchHelper } from "../lead/helperTurn.ts";
import { holds } from "../people/handoverRows.ts";
import { wokenByGiving } from "../spaceEngine/triggers/wake.ts";
import {
  closedServiceUsers,
  connectionAllowsTeammates,
  liveConnections,
  personConnections,
  type ConnectionRow,
} from "./ConnectionRows.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/**
 * The one person a turn is for: everyone who reads or asked is that one person, and every chat it
 * answers or was asked from is their own direct chat with this agent. A turn that gains a reader
 * loses it at the next call; an aborted turn has none. An owner-level person's turn must also be
 * owner-only, as their company mailbox needs.
 */
export const aloneWith = Effect.fn("AvalonConnections.aloneWith")(function* (turn: Turn) {
  if (yield* aborted(turn)) return null;
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return null;
  const people = [...new Set([...behind.readers, ...behind.askers])];
  if (people.length !== 1) return null;
  const person = AvalonPersonId.make(people[0]!);
  if (behind.level.has(person) && (yield* effectiveAudience(turn)) !== "owner_only") return null;
  // No chat behind the turn proves nothing: `IN ()` would match no chat and look like all of them.
  if (behind.chats.length === 0) return null;
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* sql<{ chatId: string }>`SELECT DISTINCT chat_id AS "chatId" FROM (
      SELECT CASE WHEN tag IN ${sql.in(CHAT_ANSWER_TAGS)} THEN json_extract(json, '$.chatId') END
        AS chat_id FROM avalon_events
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      UNION ALL SELECT json_extract(json, '$.origin.chatId') FROM avalon_events
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      UNION ALL SELECT owner_chat_id FROM avalon_leads
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND NOT EXISTS (
        SELECT 1 FROM avalon_events WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId}
          AND wakeup_id = ${turn.wakeupId} AND tag IN ${sql.in(CHAT_ANSWER_TAGS)}
          AND json_extract(json, '$.chatId') IS NOT NULL))
    WHERE chat_id IS NOT NULL ORDER BY chat_id`;
  if (chats.length !== 1) return null;
  const own = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${turn.orgId}
    AND chat_id = ${chats[0]!.chatId} AND kind = 'direct' AND archived_at IS NULL
    AND direct_key = ${directKey(person, turn.agentId)} LIMIT 1`;
  return own.length === 1 ? person : null;
});

/**
 * `aloneWith`, when the turn may also use what is that person's own: their mailbox, connections and
 * keys. Giving the agent a record in a Space asks for that record alone, so it opens none of them.
 */
export const mailboxPerson = Effect.fn("AvalonConnections.mailboxPerson")(function* (turn: Turn) {
  return (yield* wokenByGiving(turn)) ? null : yield* aloneWith(turn);
});

/**
 * The person a turn works for: `aloneWith`'s, or, across their own direct chats with several live
 * agents (a batch, or a pass-on for them), only when they themselves asked in it. A pulse or
 * finished task there with nobody asking works for nobody.
 */
export const workingFor = Effect.fn("AvalonConnections.workingFor")(function* (turn: Turn) {
  const own = yield* aloneWith(turn);
  if (own !== null || (yield* aborted(turn))) return own;
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return null;
  const people = [...new Set([...behind.readers, ...behind.askers])];
  if (people.length !== 1) return null;
  const person = AvalonPersonId.make(people[0]!);
  if (!behind.askers.has(person)) return null;
  if (behind.level.has(person) && (yield* effectiveAudience(turn)) !== "owner_only") return null;
  // No chat behind the turn proves nothing: `IN ()` would match no chat and look like all of them.
  if (behind.chats.length === 0) return null;
  const sql = yield* SqlClient.SqlClient;
  const agents = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_agents
    WHERE org_id = ${turn.orgId} AND retired_at IS NULL ORDER BY agent_id`;
  if (agents.length === 0) return null;
  const chats = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${turn.orgId}
    AND chat_id IN ${sql.in(behind.chats)} AND kind = 'direct' AND archived_at IS NULL
    AND direct_key IN ${sql.in(agents.map((row) => directKey(person, AvalonAgentId.make(row.agentId))))}`;
  return chats.length === behind.chats.length ? person : null;
});

/** The person whose own mailboxes a turn reads (`turnMailboxes`), as `mailboxPerson` limits it. */
export const readingPerson = Effect.fn("AvalonConnections.readingPerson")(function* (turn: Turn) {
  return (yield* wokenByGiving(turn)) ? null : yield* workingFor(turn);
});

/**
 * Which connections a turn may use, by stored rows alone; every connection tool goes through it.
 * Company mailboxes everyone behind the turn holds (`held`, theirs to `Operations`). Services not
 * open to everyone where the owner level alone reads, or as `openedHere` says. A person's own only
 * in a turn that is theirs alone and they asked or set (`readingPerson`).
 */
export const turnMailboxes = Effect.fn("AvalonConnections.turnMailboxes")(function* (turn: Turn) {
  if (yield* aborted(turn))
    return {
      company: false,
      person: null,
      alone: null,
      rows: [] as ReadonlyArray<ConnectionRow>,
      held: new Set<string>() as ReadonlySet<string>,
    };
  const helper = yield* Effect.serviceOption(AvalonResearchHelper);
  const asker = Option.isNone(helper) ? undefined : yield* helperAsker(turn);
  if (asker !== undefined) return yield* askerMailboxes(turn, asker);
  const company = (yield* effectiveAudience(turn)) === "owner_only";
  const person = yield* readingPerson(turn);
  const own: ReadonlyArray<ConnectionRow> =
    person === null ? [] : yield* personConnections(turn.orgId, person);
  const outside =
    !company &&
    ((yield* outsideTriage(turn)) !== undefined || (yield* outsideReview(turn)) !== undefined);
  const live: ReadonlyArray<ConnectionRow> = outside
    ? []
    : yield* openedHere(turn, yield* liveConnections(turn.orgId));
  const held = company ? new Set<string>() : yield* heldMailboxes(turn, live);
  const companyRows = live.flatMap((row): ReadonlyArray<ConnectionRow> =>
    row.kind === "builtin"
      ? company || held.has(row.connectionId)
        ? [row]
        : // The company calendar is everyone's: its mailbox is reached for calendar tools alone.
          row.preset !== null && avalonIsOwnerClientService(row.preset)
          ? [{ ...row, calendarOnly: true }]
          : []
      : company || connectionAllowsTeammates(row)
        ? [row]
        : [],
  );
  const rows: ReadonlyArray<ConnectionRow> = [...own, ...companyRows];
  // `alone`: the turn is one person's, mailbox or not (`mailboxPerson`, for keys and offers);
  // `person`: theirs is connected and read here.
  const alone = yield* mailboxPerson(turn);
  return { company, person: own.length === 0 ? null : person, alone, rows, held };
});

/** `live`, with each service not open to everyone marked where all behind the turn may use it. */
const openedHere = Effect.fnUntraced(function* (turn: Turn, live: ReadonlyArray<ConnectionRow>) {
  return yield* Effect.forEach(live, (row) =>
    row.openToPerson == null
      ? Effect.succeed(row)
      : closedServiceUsers(turn.orgId, row).pipe(
          Effect.flatMap((users) => turnAmong(turn, users)),
          Effect.map((isOpen): ConnectionRow => (isOpen ? { ...row, openHere: true } : row)),
        ),
  );
});

/**
 * A helper started for one asker opens the company mailboxes that person holds, whoever else is
 * behind the turn; never anyone's own mailbox. Other connections are the turn's.
 */
const askerMailboxes = Effect.fnUntraced(function* (turn: Turn, asker: AvalonPersonId) {
  const live = yield* openedHere(turn, yield* liveConnections(turn.orgId));
  const held = new Set<string>();
  for (const row of live)
    if (
      row.kind === "builtin" &&
      (yield* holds(turn.orgId, asker, "mailbox", row.connectionId).pipe(
        Effect.orElseSucceed(() => false),
      ))
    )
      held.add(row.connectionId);
  const rows = live.filter((row) =>
    row.kind === "builtin" ? held.has(row.connectionId) : connectionAllowsTeammates(row),
  );
  return { company: false, person: null, alone: null, rows, held: held as ReadonlySet<string> };
});

/** The company mailboxes among `live` that everyone behind a shared turn holds (`turnHolds`). */
const heldMailboxes = Effect.fnUntraced(function* (turn: Turn, live: ReadonlyArray<ConnectionRow>) {
  const held = new Set<string>();
  for (const row of live)
    if (
      row.kind === "builtin" &&
      (yield* turnHolds({ ...turn, sharedOnly: true }, "mailbox", row.connectionId))
    )
      held.add(row.connectionId);
  return held;
});

/** Whether a connection answers to `name` as `resolveAmong` reads it: id, address or label. */
const answersTo = (name: string) => {
  const wanted = name.trim().toLowerCase();
  return (row: { connectionId: string; accountLabel: string | null; label: string }) =>
    row.connectionId === name.trim() ||
    row.accountLabel?.toLowerCase() === wanted ||
    row.label.toLowerCase() === wanted;
};

/**
 * Why a person's own mailbox named by id, address or label can't be read in this turn: its person
 * hears it is theirs, a turn only the owner level reads hears whose it is. Undefined when a mailbox
 * the turn reaches answers to it, none does, or for anyone else: they get the not-found answer
 * (`NOT_FOUND_HERE`), so a guess learns nothing.
 */
export const ownMailboxOutOfTurn = Effect.fn("AvalonConnections.ownMailboxOutOfTurn")(function* (
  turn: Turn,
  name: string,
  reached: ReadonlyArray<ConnectionRow>,
) {
  if (reached.some(answersTo(name))) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const wanted = name.trim().toLowerCase();
  const [row] = yield* sql<{ personId: string; owner: string }>`
    SELECT k.person_id AS "personId", p.display_name AS owner
    FROM avalon_connections k JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.person_id
      AND p.removed_at IS NULL
    WHERE k.org_id = ${turn.orgId} AND k.removed_at IS NULL AND k.person_id IS NOT NULL
      AND k.kind = 'builtin' AND (k.connection_id = ${name.trim()} OR lower(k.account_label) = ${wanted}
        OR lower(k.label) = ${wanted})
      AND k.connection_id NOT IN ${sql.in(["", ...reached.map((one) => one.connectionId)])}
    ORDER BY k.connection_id LIMIT 1`;
  if (row === undefined) return undefined;
  const askers = (yield* peopleBehind(turn))?.askers ?? new Set<string>();
  if (askers.size === 1 && askers.has(AvalonPersonId.make(row.personId)))
    return OWN_MAILBOX_NOT_HERE(row.owner);
  return (yield* effectiveAudience(turn)) === "owner_only"
    ? SOMEONE_ELSES_MAILBOX(row.owner, (yield* mailboxPerson(turn)) !== null)
    : undefined;
});

/**
 * A note for the list: an asker's own mailboxes this turn doesn't read; and, where only the owner
 * level reads, whose own mailboxes are connected, so the agent never calls them unconnected.
 */
export const ownMailboxesOutOfTurn = Effect.fn("AvalonConnections.ownMailboxesOutOfTurn")(
  function* (turn: Turn, reached: ReadonlyArray<ConnectionRow>) {
    const askers = [...((yield* peopleBehind(turn))?.askers ?? [])];
    const ownerOnly = (yield* effectiveAudience(turn)) === "owner_only";
    if (askers.length === 0 && !ownerOnly) return undefined;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ connectionId: string; personId: string; owner: string }>`
    SELECT k.connection_id AS "connectionId", k.person_id AS "personId", p.display_name AS owner
    FROM avalon_connections k JOIN avalon_people p ON p.org_id = k.org_id AND p.person_id = k.person_id
      AND p.removed_at IS NULL
    WHERE k.org_id = ${turn.orgId} AND k.removed_at IS NULL AND k.kind = 'builtin'
      AND k.person_id IS NOT NULL
      AND (${ownerOnly ? 1 : 0} = 1 OR k.person_id IN ${sql.in(["", ...askers])})
    ORDER BY p.display_name, k.connection_id`;
    const unread = rows.filter(
      (row) => !reached.some((one) => one.connectionId === row.connectionId),
    );
    const mine = unread.some((row) => askers.includes(AvalonPersonId.make(row.personId)));
    const others = [
      ...new Set(
        unread
          .filter((row) => !askers.includes(AvalonPersonId.make(row.personId)))
          .map((row) => row.owner),
      ),
    ];
    const direct = ownerOnly && others.length > 0 && (yield* mailboxPerson(turn)) !== null;
    const notes = [
      ...(mine ? [OWN_MAILBOXES_ELSEWHERE] : []),
      ...(ownerOnly && others.length > 0 ? [OTHERS_OWN_MAILBOXES(others, direct)] : []),
    ];
    return notes.length === 0 ? undefined : notes.join(" ");
  },
);

export const OWN_MAILBOX_NOT_HERE = (owner: string) =>
  `That mailbox is ${owner}'s own. It is read only when ${owner} asks in their own chat with an agent and nobody else is in the turn; this turn isn't that. Nothing was read. Tell them in one line to ask in their own chat with you.`;
const ASK_THEM = (owner: string) =>
  `Ask ${owner} for one read with avalon_connection_call, connection mail, arguments.mailboxPerson set to their name. Only their Allow once reads it.`;
const ASK_IN_OWN_CHAT = "Whoever wants a read can ask for it in their own chat with you.";
/** Where only the owner level reads: whose it is and the way forward, never "not connected". */
export const SOMEONE_ELSES_MAILBOX = (owner: string, direct = true) =>
  `That mailbox is ${owner}'s own and private to them: you need their tap for a read here. Nothing was read. ${direct ? ASK_THEM(owner) : ASK_IN_OWN_CHAT}`;
/** Someone else's own mailbox and a name nothing answers to get these same words. */
export const NOT_FOUND_HERE =
  "No connection you can use here answers to that name; avalon_connection_tools lists them. For a company mailbox only the person asking holds, start one helper for them (avalon_helpers with forAsker) and pass on what it finds. Someone else's own mailbox needs their Allow once.";
export const OTHERS_OWN_MAILBOXES = (owners: ReadonlyArray<string>, direct = true) =>
  `${owners.join(", ")} ${owners.length === 1 ? "has an own mailbox" : "each have own mailboxes"} connected, private to ${owners.length === 1 ? "them" : "each"}: each read for someone else needs their tap. Asked about one, say whose it is and that it is private, never that it isn't connected. ${direct ? ASK_THEM(owners.length === 1 ? owners[0]! : "them") : ASK_IN_OWN_CHAT}`;
const OWN_MAILBOXES_ELSEWHERE =
  "Own mailboxes of whoever asked here aren't read in this turn: someone else asked or reads here. Each is read when its person asks in their own chat with an agent and nobody else is in the turn; say so if asked about one.";

/** Names no connection, so a teammate reading the chat learns none's name. */
export const CLOSED_TO_TEAMMATES_UNNAMED =
  "Connected services are closed to teammates here, so none is used in chats teammates can read. Ask in your own chat.";

/**
 * Why an owner-level asker's turn others read reaches no connection, when that is because the
 * company's only one is closed to teammates (`turnMailboxes` drops it), without its name. A named
 * one is answered as a name that matches nothing: a guess there confirms no connection exists.
 */
export const closedToTeammates = Effect.fn("AvalonConnections.closedToTeammates")(function* (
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
export const ownDirectChat = Effect.fn("AvalonConnections.ownDirectChat")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId}
    AND kind = 'direct' AND archived_at IS NULL
    AND direct_key = ${directKey(AvalonPersonId.make(personId), AvalonAgentId.make(agentId))} LIMIT 1`;
  return rows.length === 1;
});
