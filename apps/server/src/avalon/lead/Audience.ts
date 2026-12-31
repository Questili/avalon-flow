import {
  AvalonPersonId,
  type AvalonAgentId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { AVALON_SCOPE_OWNERS } from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { liveScopes } from "../access/liveScopes.ts";
import { ruleMakers } from "../arrivals/ruleMakers.ts";
import { typedSql } from "../chat/keySent.ts";
import { ownerRoutineSetter, personalSetter } from "../scheduled/personal.ts";
import { ownerLevelPeople, ownerLevelSql } from "../people/AvalonAccess.ts";
import { outsideTriage } from "./outsideTriage.ts";
import { outsideReview } from "./outsideReview.ts";

/**
 * Who can read a lead turn's reply. Invariant: only an `owner_only` turn sees or changes the
 * owner's private context (memory, files, GitHub, other chats). Every capability that touches it
 * asks `effectiveAudience`, and every tool call passes `SharedTools` first; anything it can't
 * settle from stored rows is `shared`.
 */
export type TurnAudience = "owner_only" | "shared";

/**
 * Events that answer in the chat they name: a finished task names the chat its work was asked in,
 * a teammate's task their direct chat with the lead, an answer the chat that asked for it, and a
 * pulse made for one person (`draftWake.ts`) their direct chat with the lead, and bills to read
 * the chat of their batch's card, and a review someone asked for their direct chat with the lead.
 */
export const CHAT_ANSWER_TAGS = [
  "chat.message",
  "widget.action",
  "chat.reaction",
  "record.changed",
  "task.finished",
  "deferral.due",
  "pulse",
  "bills.read",
  "github",
];

/**
 * Active non-owner-level people currently in the chat (`avalon_chats.shared_at` is left unused).
 * Task chats stay always shared, and so does a chat a person moved to a scope others read; group
 * chats return to owner-tier access when the last non-owner-level member leaves.
 */
interface ChatPeople {
  readonly others: number;
  readonly taskRecordId: string | null;
  readonly wide: number;
}
const ownerTierChat = (row: ChatPeople) =>
  row.others === 0 && row.taskRecordId === null && row.wide === 0;
const othersIn = (sql: SqlClient.SqlClient, agentId: string) =>
  sql`(SELECT COUNT(*) FROM avalon_chat_members m
    WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'person'
      AND m.left_at IS NULL
      AND m.person_id IS NOT (SELECT a.owner_person_id FROM avalon_agents a
        WHERE a.org_id = c.org_id AND a.agent_id = ${agentId})
      AND NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))})`;
// A chat moved to a scope others read (`avalon.scopes.transfer`) is theirs before any of them joins.
const chatPeople = (sql: SqlClient.SqlClient, agentId: string) =>
  sql`${othersIn(sql, agentId)} AS others, c.task_record_id AS "taskRecordId",
    (c.scope_id IS NOT NULL AND c.scope_id <> ${AVALON_SCOPE_OWNERS}
      AND c.scope_id NOT LIKE 'private:%') AS wide`;

/**
 * `owner_only` when only owner-level people can read the reply: no one else is currently in a
 * chat it answers or was asked from, and every stored author, reactor and asker is owner-level.
 * From stored rows only, never model text.
 */
export const turnAudience = Effect.fn("AvalonAudience.turnAudience")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: string;
  }) {
    const sql = yield* SqlClient.SqlClient;
    // A stranger's pull request is reviewed as the team would read it.
    if ((yield* outsideTriage(input)) !== undefined || (yield* outsideReview(input)) !== undefined)
      return "shared" as const;
    const [lead] = yield* sql<{ owner: string; ownerChatId: string }>`
      SELECT a.owner_person_id AS owner, l.owner_chat_id AS "ownerChatId" FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}
        AND a.role = 'lead' AND a.retired_at IS NULL
      ORDER BY l.agent_id`;
    if (lead === undefined) return "shared" as const;
    const level = (yield* ownerLevelPeople(input.orgId)).add(lead.owner);
    const events = yield* sql<{
      tag: string;
      mailRule: string | null;
      chatId: string | null;
      originChatId: string | null;
      originPersonId: string | null;
      provenance: string | null;
      provenancePersonId: string | null;
      messageChatId: string | null;
      authorKind: string | null;
      authorPersonId: string | null;
      subjectType: string | null;
    }>`
      SELECT e.tag, json_extract(e.json, '$.chatId') AS "chatId",
        json_extract(e.json, '$.rule.ruleId') AS "mailRule",
        json_extract(e.json, '$.origin.chatId') AS "originChatId",
        json_extract(e.json, '$.origin.personId') AS "originPersonId",
        json_extract(e.json, '$.provenance._tag') AS provenance,
        json_extract(e.json, '$.provenance.personId') AS "provenancePersonId",
        m.chat_id AS "messageChatId", m.author_kind AS "authorKind",
        m.author_person_id AS "authorPersonId",
        json_extract(e.json, '$.subject.type') AS "subjectType"
      FROM avalon_events e
      LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
        AND m.message_id = json_extract(e.json, '$.messageId')
        AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
      WHERE e.org_id = ${input.orgId} AND e.agent_id = ${input.agentId}
        AND e.wakeup_id = ${input.wakeupId}
      ORDER BY e.event_id`;
    if (events.length === 0) return "shared" as const;
    const chats = new Set<string>();
    const fired = new Set<string>();
    let answersChat = false;
    for (const event of events) {
      if (event.tag === "chat.message" || event.tag === "widget.action") {
        answersChat = true;
        if (event.chatId === null || event.messageChatId !== event.chatId) return "shared" as const;
        if (event.authorKind === "human" && !level.has(event.authorPersonId ?? ""))
          return "shared" as const;
      } else if (event.tag === "chat.reaction") {
        answersChat = true;
        if (event.chatId === null) return "shared" as const;
        if (event.provenance === "human" && !level.has(event.provenancePersonId ?? ""))
          return "shared" as const;
      } else if (
        (event.tag === "record.changed" ||
          event.tag === "task.finished" ||
          event.tag === "deferral.due" ||
          event.tag === "github" ||
          (event.tag === "pulse" && event.mailRule !== null)) &&
        event.chatId !== null
      ) {
        if (event.subjectType === "reminder" || event.subjectType === "scheduled_task")
          fired.add(event.chatId);
        answersChat = true;
      }
      // A turn answers where each event names, of any kind: a finished task where it was asked
      // for, bills on their batch's card. Everyone in that chat reads the answer.
      if (CHAT_ANSWER_TAGS.includes(event.tag) && event.chatId !== null) chats.add(event.chatId);
      if (event.originPersonId !== null && !level.has(event.originPersonId))
        return "shared" as const;
      if (event.originChatId !== null) chats.add(event.originChatId);
    }
    // A room's own reminder or routine fired there never gets anyone's "Only you" memory.
    if (fired.size > 0) {
      const rooms = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${input.orgId}
        AND chat_id IN ${sql.in([...fired])} AND kind <> 'direct' LIMIT 1`;
      if (rooms.length > 0) return "shared" as const;
    }
    if (!answersChat) chats.add(lead.ownerChatId);
    const rows = yield* sql<ChatPeople>`
      SELECT ${chatPeople(sql, input.agentId)}
      FROM avalon_chats c WHERE c.org_id = ${input.orgId} AND c.chat_id IN ${sql.in([...chats])}
      ORDER BY c.chat_id`;
    return rows.length === chats.size && rows.every(ownerTierChat)
      ? ("owner_only" as const)
      : ("shared" as const);
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon turn audience unavailable; treating the turn as shared", {
      cause,
    }).pipe(Effect.as<TurnAudience>("shared")),
  ),
);

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/**
 * The people behind a turn, from stored rows. Readers: human members of each chat it answers in or
 * was asked from (else the owner chat). Askers: whose act it carries out (author, reactor, origin,
 * a task's assigner, an answered ask). Who put it on a task (`joined`) or is quoted only reads.
 */
export const peopleBehind = Effect.fn("AvalonAudience.peopleBehind")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ owner: string; ownerChatId: string }>`
    SELECT a.owner_person_id AS owner, l.owner_chat_id AS "ownerChatId" FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${turn.orgId} AND l.agent_id = ${turn.agentId} ORDER BY l.agent_id`;
  if (lead === undefined) return undefined;
  const events = yield* sql<{
    chatId: string | null;
    originChatId: string | null;
    asker: string | null;
    originPersonId: string | null;
    joined: number;
  }>`
    SELECT CASE WHEN e.tag IN ${sql.in(CHAT_ANSWER_TAGS)} THEN json_extract(e.json, '$.chatId') END AS "chatId",
      json_extract(e.json, '$.origin.chatId') AS "originChatId",
      json_extract(e.json, '$.origin.personId') AS "originPersonId",
      CASE
        WHEN e.tag IN ('chat.message', 'widget.action') THEN (SELECT m.author_person_id
          FROM avalon_messages m WHERE m.org_id = e.org_id AND m.author_kind = 'human'
            AND m.message_id = json_extract(e.json, '$.messageId')
            AND m.chat_id = json_extract(e.json, '$.chatId'))
        WHEN e.tag IN ('chat.reaction', 'record.changed')
          AND json_extract(e.json, '$.provenance._tag') = 'human'
          THEN json_extract(e.json, '$.provenance.personId')
        -- An answered ask carries on someone's request: the person whose own chat it wakes, else
        -- whoever answered it. A receipt starts no turn and asks nothing.
        WHEN e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type') = 'ask'
          AND json_extract(e.json, '$.subject.ending') = 'answered'
          AND json_extract(e.json, '$.subject.receipt') IS NULL
          THEN COALESCE((SELECT m.person_id FROM avalon_chats c JOIN avalon_chat_members m
              ON m.org_id = c.org_id AND m.chat_id = c.chat_id
            WHERE c.org_id = e.org_id AND c.chat_id = json_extract(e.json, '$.chatId')
              AND c.kind = 'direct' AND m.principal_kind = 'person' AND m.left_at IS NULL
              AND m.person_id IS NOT NULL
            ORDER BY m.person_id LIMIT 1),
            (SELECT json_extract(a.answer_json, '$.personId') FROM avalon_asks a
            WHERE a.org_id = e.org_id AND a.ask_id = json_extract(e.json, '$.subject.askId')
              AND a.ending = 'answered'))
        END AS asker,
      (e.tag = 'record.changed' AND json_extract(e.json, '$.reason') = 'joined') AS joined
    FROM avalon_events e
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
    ORDER BY e.event_id`;
  const chats = new Set<string>();
  const askers = new Set<AvalonPersonId>();
  const joiners = new Set<AvalonPersonId>();
  let answersChat = false;
  for (const event of events) {
    if (event.chatId !== null) {
      answersChat = true;
      chats.add(event.chatId);
    }
    if (event.originChatId !== null) chats.add(event.originChatId);
    const into = event.joined === 1 ? joiners : askers;
    if (event.asker !== null) into.add(AvalonPersonId.make(event.asker));
    if (event.originPersonId !== null) into.add(AvalonPersonId.make(event.originPersonId));
  }
  if (!answersChat) chats.add(lead.ownerChatId);
  const members = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${turn.orgId} AND chat_id IN ${sql.in([...chats])}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  return {
    owner: AvalonPersonId.make(lead.owner),
    readers: new Set([...members.map((row) => AvalonPersonId.make(row.personId)), ...joiners]),
    askers,
    level: (yield* ownerLevelPeople(turn.orgId)).add(lead.owner),
    chats: [...chats].toSorted(),
  };
});

/**
 * The people behind a turn whose view a `view` tool reads at: every one who is not owner-level,
 * and which of them asked. Empty means the owner alone.
 */
export const turnPeople = Effect.fn("AvalonAudience.turnPeople")(function* (turn: Turn) {
  const reach = yield* turnReach(turn);
  if (reach === undefined) return undefined;
  return {
    people: reach.people,
    askers: reach.people.filter((person) => reach.askers.has(person)),
    owner: reach.owner,
  };
});

/**
 * A chat is read by everyone in its scope, not only who has opened it: a task's discussion by
 * whoever reads the task. So the people a turn reads for are the ones behind it and, with them,
 * everyone below the owner level in the scope of a chat it answers: nothing it says there tells
 * one of them what they could not read themselves.
 */
const turnReach = Effect.fn("AvalonAudience.turnReach")(function* (turn: Turn) {
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return undefined;
  const members = [...new Set([...behind.readers, ...behind.askers])].filter(
    (person) => !behind.level.has(person),
  );
  const reach = yield* liveScopes(yield* SqlClient.SqlClient).turnReach(turn.orgId, {
    people: members,
    chatIds: behind.chats,
  });
  return {
    // The owner speaking first in a task's discussion still answers where its readers read.
    people: [
      ...new Set([...members, ...reach.readers.filter((person) => !behind.level.has(person))]),
    ].toSorted(),
    askers: behind.askers,
    level: behind.level,
    owner: behind.owner,
  };
});

/**
 * Everyone who reads what a turn says or was asked for, at any level: what it is told of may be
 * named to it only when all of them may open it. Null when stored rows don't settle who that is.
 */
export const turnReaders = Effect.fn("AvalonAudience.turnReaders")(function* (turn: Turn) {
  const behind = yield* peopleBehind(turn);
  const reach = yield* turnReach(turn);
  if (behind === undefined || reach === undefined) return null;
  const people = [...new Set([...behind.readers, ...behind.askers, ...reach.people])].toSorted();
  // Shared with nobody below the owner level is a stranger's turn: it reads as the team would.
  return people.length === 0 ||
    (reach.people.length === 0 && (yield* effectiveAudience(turn)) === "shared")
    ? null
    : people;
});

/** The one person whose act the turn carries out, or null when there is none or more than one. */
export const turnAsker = Effect.fn("AvalonAudience.turnAsker")(function* (turn: Turn) {
  const askers = [...((yield* peopleBehind(turn))?.askers ?? [])];
  return askers.length === 1 ? (askers[0] ?? null) : null;
});

/** People among these who are still in the company. */
const stillHere = Effect.fn("AvalonAudience.stillHere")(function* (
  orgId: string,
  people: ReadonlyArray<string>,
) {
  if (people.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT a.person_id AS "personId"
    FROM avalon_people a WHERE a.org_id = ${orgId} AND a.person_id IN ${sql.in([...people])}
      AND a.removed_at IS NULL ORDER BY a.person_id`;
  return rows.map((row) => row.personId);
});

/** Everyone who typed a message or tapped a card in the wake-up that source event `source` began. */
const sourceTypists = Effect.fnUntraced(function* (orgId: string, source: string) {
  const sql = yield* SqlClient.SqlClient;
  const typists = yield* sql<{ personId: string }>`SELECT DISTINCT m.author_person_id AS "personId"
    FROM avalon_events src
    JOIN avalon_events e ON e.org_id = src.org_id AND e.agent_id = src.agent_id
      AND e.wakeup_id = src.wakeup_id AND e.tag IN ('chat.message', 'widget.action')
    JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND ${sql.literal(typedSql("m"))}
      AND m.author_person_id IS NOT NULL
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
    WHERE src.org_id = ${orgId} AND src.event_id = ${source}
      AND src.tag IN ('chat.message', 'widget.action') AND src.wakeup_id IS NOT NULL
    ORDER BY m.author_person_id`;
  return typists.map((row) => row.personId);
});

/** A due item's setter by the one rule, and `also`: people its words may be from, never its asker. */
type DueSetter = { readonly setter: string | null; readonly also: ReadonlyArray<string> };
const nobody: DueSetter = { setter: null, also: [] };

/**
 * Who set a reminder, follow-up or routine kept in memory: the item still stands, its setter is the person
 * bound to its setup (or its owner-level owner), and it came from that person's own typed message
 * or card tap, the only one in that wake-up. Otherwise nobody, with whoever typed there `also`.
 */
const memorySetter = Effect.fn("AvalonAudience.memorySetter")(function* (
  orgId: AvalonOrgId,
  type: string,
  itemId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  // A reminder and a follow-up are both a one-time deferral run, set up the same way.
  const reminder = type === "reminder" || type === "deferral";
  const control = reminder ? `deferral:${itemId}:due` : `schedule:${itemId}`;
  const deleted = sql`EXISTS (SELECT 1 FROM avalon_scheduled_control x WHERE x.org_id = ${orgId}
    AND x.id = ${control} AND x.deleted_at IS NOT NULL)`;
  const setupKey = `personal-schedule:${itemId}:`;
  const sources = reminder
    ? yield* sql<{ source: string | null }>`SELECT CASE WHEN json_valid(d.snapshot_json)
          THEN COALESCE(json_extract(d.snapshot_json, '$.source.sourceEvent'),
            json_extract(d.snapshot_json, '$.setFrom')) END AS source
        FROM avalon_deferral_runs d WHERE d.org_id = ${orgId} AND d.item_id = ${itemId}
          AND d.state NOT IN ('disarmed', 'undone') AND NOT ${deleted}`
    : yield* sql<{ source: string | null }>`SELECT DISTINCT
          substr(c.call_key, ${setupKey.length + 1}) AS source
        FROM avalon_scheduled_tasks t JOIN avalon_lead_tool_calls c ON c.org_id = t.org_id
          AND substr(c.call_key, 1, ${setupKey.length}) = ${setupKey}
        WHERE t.org_id = ${orgId} AND t.item_id = ${itemId} AND t.state = 'active'
          AND NOT ${deleted}`;
  const [only] = sources;
  const source = sources.length === 1 ? only?.source : null;
  if (source === null || source === undefined) return nobody;
  const bound = yield* personalSetter(
    sql,
    orgId,
    itemId,
    reminder ? "deferral" : "schedule",
    source,
  );
  const [kept] =
    bound === undefined
      ? yield* sql<{ personId: string }>`SELECT owner_person_id AS "personId"
          FROM avalon_scheduled_memory WHERE org_id = ${orgId} AND item_id = ${itemId}
          ORDER BY id LIMIT 1`
      : [];
  const setter =
    bound ??
    (kept !== undefined && (yield* ownerRoutineSetter(sql, orgId, kept.personId))
      ? kept.personId
      : undefined);
  if (setter === undefined) return nobody;
  const typists = yield* sourceTypists(orgId, source);
  if (typists.length !== 1 || typists[0] !== setter) return { setter: null, also: typists };
  // The item must come from that person's own message, not another event of the wake-up.
  const [own] = yield* sql`SELECT 1 FROM avalon_events src
    JOIN avalon_messages m ON m.org_id = src.org_id
      AND m.message_id = json_extract(src.json, '$.messageId')
      AND m.chat_id = json_extract(src.json, '$.chatId')
    WHERE src.org_id = ${orgId} AND src.event_id = ${source}
      AND m.author_person_id = ${setter}`;
  return own === undefined ? { setter: null, also: [setter] } : { setter, also: [] };
});

/**
 * Who set each schedule, routine and reminder due in a turn, the rule `chatAsker` and `turnActors`
 * share: a live schedule's setter, with the others who typed where it was set `also`, or
 * `memorySetter`'s; only when the run's origin agrees. Otherwise nobody, with the setter `also`.
 */
const dueSetters = Effect.fnUntraced(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<{
    itemId: string | null;
    type: string;
    origin: string | null;
    native: number;
    saidBy: string | null;
    source: string | null;
    deleted: number;
    chat: string | null;
  }>`
    SELECT json_extract(e.json, '$.subject.itemId') AS "itemId",
      json_extract(e.json, '$.subject.type') AS type,
      json_extract(e.json, '$.origin.personId') AS origin,
      -- The chat the turn answers: an event in the lead's own chat names none, as in peopleBehind.
      COALESCE(json_extract(e.json, '$.origin.chatId'), json_extract(e.json, '$.chatId'),
        l.owner_chat_id) AS chat,
      s.schedule_id IS NOT NULL AS native, s.said_by AS "saidBy", s.source_event AS source,
      COALESCE(s.deleted_at IS NOT NULL, 0) AS deleted
    FROM avalon_events e
    LEFT JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
    LEFT JOIN avalon_schedules s ON s.org_id = e.org_id AND s.agent_id = e.agent_id
      AND s.schedule_id = json_extract(e.json, '$.subject.itemId')
    WHERE e.org_id = ${turn.orgId}
      AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') IN ('scheduled_task', 'reminder', 'deferral')
    ORDER BY e.event_id`;
  return yield* Effect.forEach(due, (one) =>
    Effect.gen(function* () {
      if (one.itemId === null) return nobody;
      // A schedule row decides for its own runs, even once deleted: then nobody asked.
      const found: DueSetter =
        one.native === 1
          ? one.deleted === 1 || one.saidBy === null
            ? { setter: null, also: one.saidBy === null ? [] : [one.saidBy] }
            : {
                setter: one.saidBy,
                also:
                  one.source === null
                    ? []
                    : (yield* sourceTypists(turn.orgId, one.source)).filter(
                        (person) => person !== one.saidBy,
                      ),
              }
          : yield* memorySetter(turn.orgId, one.type, one.itemId);
      if (found.setter === null) return found;
      // An owner-level setter's run carries no person in its origin; anyone else's names them.
      // Any setter counts only while still in the chat the turn answers, an owner-level one also
      // owner level now: the same test as `ownerInChatSql`.
      const named = one.origin === null || one.origin === found.setter;
      const [level] = yield* sql<{ owner: number; inChat: number }>`SELECT ${sql.literal(
        ownerLevelSql("p.org_id", "p.person_id"),
      )} AS owner, ${
        one.chat === null
          ? sql`0`
          : sql`EXISTS (SELECT 1 FROM avalon_chat_members cm WHERE cm.org_id = p.org_id
              AND cm.chat_id = ${one.chat} AND cm.principal_kind = 'person'
              AND cm.person_id = p.person_id AND cm.left_at IS NULL)`
      } AS "inChat" FROM avalon_people p WHERE p.org_id = ${turn.orgId}
        AND p.person_id = ${found.setter} AND p.removed_at IS NULL`;
      const agrees =
        named &&
        level !== undefined &&
        (one.origin === null ? level.owner === 1 : true) &&
        level.inChat === 1;
      return agrees ? found : { setter: null, also: [...found.also, found.setter] };
    }),
  );
});

/** Everyone whose own typed message or tapped card is in this turn. */
export const turnTypists = Effect.fn("AvalonAudience.turnTypists")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const typed = yield* sql<{ personId: string }>`
    SELECT DISTINCT m.author_person_id AS "personId"
    FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND ${sql.literal(typedSql("m"))}
      AND m.author_person_id IS NOT NULL
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
    WHERE e.org_id = ${turn.orgId}
      AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag IN ('chat.message', 'widget.action')
    ORDER BY m.author_person_id`;
  return typed.map((row) => row.personId);
});

/**
 * The one person still here who asked in this turn: the sole typed author, or the setter behind a
 * due reminder or routine (a live schedule's, or the one typist whose message a memory item came
 * from). Reactions, record changes and forwarded origins never count.
 */
export const chatAsker = Effect.fn("AvalonAudience.chatAsker")(function* (turn: Turn) {
  if (yield* aborted(turn)) return null;
  const askers = new Set(yield* turnTypists(turn));
  // As `turnActors`: a due item with no setter is nobody's ask, and whoever its words are from asks.
  for (const one of yield* dueSetters(turn)) {
    if (one.setter === null) return null;
    askers.add(one.setter);
    for (const person of one.also) askers.add(person);
  }
  const here = yield* stillHere(turn.orgId, [...askers]);
  return here.length === 1 ? AvalonPersonId.make(here[0]!) : null;
});

/**
 * The one person whose own live schedule or reminder alone woke this turn: every event is a due
 * item they set, by `dueSetters`' rule, with nobody else's words behind it and no one asking.
 */
export const scheduleSetter = Effect.fn("AvalonAudience.scheduleSetter")(function* (turn: Turn) {
  if (yield* aborted(turn)) return null;
  const sql = yield* SqlClient.SqlClient;
  const [other] = yield* sql`SELECT 1 FROM avalon_events e WHERE e.org_id = ${turn.orgId}
      AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND NOT (e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type')
        IN ('scheduled_task', 'reminder', 'deferral'))
    LIMIT 1`;
  if (other !== undefined) return null;
  if (((yield* peopleBehind(turn))?.askers.size ?? 1) > 0) return null;
  const due = yield* dueSetters(turn);
  const setters = new Set(due.map((one) => one.setter));
  const [setter] = setters;
  if (setters.size !== 1 || setter == null || due.some((one) => one.also.length > 0)) return null;
  return (yield* stillHere(turn.orgId, [setter])).length === 1 ? AvalonPersonId.make(setter) : null;
});

/**
 * Who a turn acts for: the people who asked in it, the setters of the schedules, routines and
 * reminders that woke it (`dueSetters`), and anyone whose words those may be (`also`); `unowned`
 * when one of them names no setter. Wider than `chatAsker` on purpose: more people only holds more.
 */
const turnActors = Effect.fnUntraced(function* (
  turn: Turn,
  reach?: Effect.Success<ReturnType<typeof turnReach>>,
) {
  const behind = reach ?? (yield* peopleBehind(turn));
  if (behind === undefined) return undefined;
  const actors = new Set<string>(behind.askers);
  let unowned = false;
  for (const one of [...(yield* dueSetters(turn)), ...(yield* ruleMakers(turn))]) {
    if (one.setter === null) unowned = true;
    else actors.add(one.setter);
    for (const person of one.also) actors.add(person);
  }
  return { actors, unowned, level: behind.level };
});

/** The people below owner level a turn acts for, askers and schedule setters alike, sorted. */
export const turnHeldAskers = Effect.fn("AvalonAudience.turnHeldAskers")(function* (turn: Turn) {
  const of = yield* turnActors(turn);
  if (of === undefined) return [];
  return [...of.actors].filter((person) => !of.level.has(person)).toSorted();
});

/**
 * Whether the person(s) this turn is acting for are owner-level: decided by who asked (in any
 * chat, including groups with teammates) or, for a schedule/routine/reminder with no human asker,
 * the person who set it up.
 */
export const turnAskerIsOwnerLevel = Effect.fn("AvalonAudience.turnAskerIsOwnerLevel")(
  function* (turn: Turn) {
    if (yield* aborted(turn)) return false;
    if ((yield* outsideTriage(turn)) !== undefined || (yield* outsideReview(turn)) !== undefined)
      return false;
    const of = yield* turnActors(turn);
    if (of === undefined) return false;
    if (of.unowned && (yield* effectiveAudience(turn)) !== "owner_only") return false;
    if (of.actors.size > 0) return [...of.actors].every((person) => of.level.has(person));
    return (yield* effectiveAudience(turn)) === "owner_only";
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon turn asker level unavailable; treating as non-owner", { cause }).pipe(
      Effect.as(false),
    ),
  ),
);

/** Whether anyone besides the lead's owner reads or asks, including in the source chat. */
export const ownerAlone = Effect.fn("AvalonAudience.ownerAlone")(function* (turn: Turn) {
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return false;
  return [...behind.readers, ...behind.askers].every((person) => person === behind.owner);
});

/** Whether every person behind the turn is in `chatId` now: what an owner-tier turn may read. */
export const behindAllIn = Effect.fn("AvalonAudience.behindAllIn")(function* (
  turn: Turn,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const behind = yield* peopleBehind(turn);
  if (behind === undefined) return false;
  const people = [...new Set([...behind.readers, ...behind.askers])];
  if (people.length === 0) return false;
  const rows = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${turn.orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IN ${sql.in(people)}
    ORDER BY person_id`;
  return rows.length === people.length;
});

/**
 * The one audience every capability check uses. `owner_only` only while the prompt was built for
 * the owner alone and the turn still is: unrecorded counts as shared, and a turn found shared once
 * stays shared until it ends (`shared_since`), whoever leaves the chat afterwards.
 */
export const effectiveAudience = Effect.fn("AvalonAudience.effectiveAudience")(
  function* (turn: Turn) {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{
      audience: string | null;
      sharedSince: number | null;
      abortedAt: number | null;
    }>`
      SELECT audience, shared_since AS "sharedSince", aborted_at AS "abortedAt" FROM avalon_wakeups
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      ORDER BY wakeup_id`;
    if (row?.audience !== "owner_only" || row.sharedSince !== null || row.abortedAt !== null)
      return "shared" as const;
    if ((yield* turnAudience(turn)) === "owner_only") return "owner_only" as const;
    const now = yield* Clock.currentTimeMillis;
    yield* sql`UPDATE avalon_wakeups SET shared_since = COALESCE(shared_since, ${now})
      WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
    return "shared" as const;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon turn audience unavailable; treating the turn as shared", {
      cause,
    }).pipe(Effect.as<TurnAudience>("shared")),
  ),
);

/** Whether every asker and reader, including scope readers, is among `allowed` now. */
export const turnAmong = Effect.fn("AvalonAudience.turnAmong")(function* (
  turn: Turn,
  allowed: ReadonlySet<string>,
) {
  if (yield* aborted(turn)) return false;
  const reach = yield* turnReach(turn);
  if (reach === undefined || reach.people.length === 0) return false;
  const actors = yield* turnActors(turn, reach);
  if (actors === undefined || actors.unowned || actors.actors.size === 0) return false;
  return [...reach.people, ...actors.actors].every((person) => allowed.has(person));
});

/** Every asker and reader, including scope readers, must hold the same handover now. */
export const turnHolds = Effect.fn("AvalonAudience.turnHolds")(
  function* (
    turn: Turn & { readonly sharedOnly?: true },
    thing: AvalonHandoverThing,
    scope?: string,
  ) {
    if (!turn.sharedOnly && (yield* effectiveAudience(turn)) === "owner_only") return true;
    // Loading the handover service with the audience pulls provider setup into its own adapter.
    const { holders } = yield* Effect.promise(() => import("../people/AvalonHandovers.ts"));
    return yield* turnAmong(turn, yield* holders(turn.orgId, thing, scope));
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon turn handover unavailable", { cause }).pipe(Effect.as(false)),
  ),
);

/** Whether the prompt may carry the owner's context: recorded owner-only, or never recorded. */
const promptPrivate = Effect.fnUntraced(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ audience: string | null }>`
    SELECT audience FROM avalon_wakeups WHERE org_id = ${turn.orgId}
      AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
    ORDER BY wakeup_id`;
  return row?.audience !== "shared";
});

/**
 * An owner-only prompt whose turn someone else can now read: it must not speak there, and takes
 * no more messages. A shared prompt never changed.
 */
export const audienceChanged = Effect.fn("AvalonAudience.audienceChanged")(
  function* (turn: Turn) {
    if (!(yield* promptPrivate(turn))) return false;
    return (yield* effectiveAudience(turn)) === "shared";
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon turn audience record unavailable", { cause }).pipe(Effect.as(true)),
  ),
);

/**
 * The chat a turn answers in, from its stored events: the first chat event's or reported work's,
 * else the lead's owner chat. `asked` when such an event woke it there.
 */
export const turnChat = Effect.fn("AvalonAudience.turnChat")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const [human] = yield* sql<{ chatId: string | null }>`
    SELECT json_extract(json, '$.chatId') AS "chatId" FROM avalon_events
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      AND tag IN ${sql.in(CHAT_ANSWER_TAGS)} AND json_extract(json, '$.chatId') IS NOT NULL
    ORDER BY priority, received_at, event_id LIMIT 1`;
  if (human?.chatId !== undefined && human.chatId !== null)
    return { chatId: human.chatId, asked: true };
  const [lead] = yield* sql<{ ownerChatId: string }>`
    SELECT owner_chat_id AS "ownerChatId" FROM avalon_leads
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} ORDER BY agent_id`;
  return lead === undefined ? undefined : { chatId: lead.ownerChatId, asked: false };
});

/** Whether a chat event or reported work of this turn came from `chatId`: what a shared turn reads. */
export const askedIn = Effect.fn("AvalonAudience.askedIn")(function* (turn: Turn, chatId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_events
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      AND tag IN ${sql.in(CHAT_ANSWER_TAGS)}
      AND json_extract(json, '$.chatId') = ${chatId}
    LIMIT 1`;
  return rows.length > 0;
});

/** `chatId` is this turn's asker's own direct chat with this agent: theirs alone to be reminded in. */
export const askersDirectChat = Effect.fn("AvalonAudience.askersDirectChat")(function* (
  turn: Turn,
  chatId: string,
) {
  if (!(yield* askedIn(turn, chatId))) return false;
  const sql = yield* SqlClient.SqlClient;
  const suffix = `:${turn.agentId}`;
  const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${turn.orgId}
    AND chat_id = ${chatId} AND kind = 'direct' AND archived_at IS NULL
    AND substr(direct_key, ${-suffix.length}) = ${suffix} LIMIT 1`;
  return rows.length > 0;
});

/** Whether the turn may read `chatId`, by the rule its chat reads use (`AvalonLevelGate.read`). */
export const mayReadChat = Effect.fn("AvalonAudience.mayReadChat")(function* (
  turn: Turn,
  chatId: string,
) {
  if (yield* aborted(turn)) return false;
  if ((yield* effectiveAudience(turn)) === "shared") return yield* askedIn(turn, chatId);
  return (yield* ownerAlone(turn)) || (yield* behindAllIn(turn, chatId));
});

/**
 * Everyone currently in the chat is owner-level (active members only) and its scope is read by
 * no one else; none is, in a chat that isn't this org's.
 */
export const ownerOnlyChat = Effect.fn("AvalonAudience.ownerOnlyChat")(function* (
  turn: Pick<Turn, "orgId" | "agentId">,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ChatPeople>`
    SELECT ${chatPeople(sql, turn.agentId)}
    FROM avalon_chats c WHERE c.org_id = ${turn.orgId} AND c.chat_id = ${chatId}
    ORDER BY c.chat_id`;
  return rows.every(ownerTierChat);
});

/**
 * Whether the turn was aborted because someone besides the owner joined a chat it answers in
 * (`abortChatTurns`): it may do nothing more anywhere.
 */
export const aborted = Effect.fn("AvalonAudience.aborted")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${turn.orgId}
    AND wakeup_id = ${turn.wakeupId} AND aborted_at IS NOT NULL LIMIT 1`;
  return rows.length > 0;
});

/**
 * In the join's transaction: aborts every running turn answering or asked from `chatId`, whatever
 * its audience (its prompt may hold what the newcomer may not read), unless `personId` is its
 * lead's owner or its reply settled. Returns the turns the caller must stop after commit.
 */
export const abortChatTurns = Effect.fn("AvalonAudience.abortChatTurns")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
  /** The one who joined; `null` when the chat's scope widened, which spares no lead's turns. */
  readonly personId: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  return yield* sql<{ agentId: AvalonAgentId; wakeupId: string }>`
    UPDATE avalon_wakeups AS w SET aborted_at = ${now}, shared_since = COALESCE(shared_since, ${now})
    WHERE w.org_id = ${input.orgId} AND w.status = 'running' AND w.aborted_at IS NULL
      AND w.settled_at IS NULL
      AND ${
        input.personId === null
          ? sql`TRUE`
          : sql`EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = w.org_id
        AND a.agent_id = w.agent_id AND a.owner_person_id IS NOT ${input.personId})`
      }
      AND (EXISTS (SELECT 1 FROM avalon_events e
          WHERE e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.wakeup_id = w.wakeup_id
            AND ((e.tag IN ${sql.in(CHAT_ANSWER_TAGS)}
                AND json_extract(e.json, '$.chatId') = ${input.chatId})
              OR json_extract(e.json, '$.origin.chatId') = ${input.chatId}))
        OR (NOT EXISTS (SELECT 1 FROM avalon_events e
            WHERE e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.wakeup_id = w.wakeup_id
              AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)} AND json_extract(e.json, '$.chatId') IS NOT NULL)
          AND EXISTS (SELECT 1 FROM avalon_leads l WHERE l.org_id = w.org_id
            AND l.agent_id = w.agent_id AND l.owner_chat_id = ${input.chatId})))
    RETURNING agent_id AS "agentId", wakeup_id AS "wakeupId"`;
});

const taskChat = Effect.fnUntraced(function* (orgId: string, chatId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId}
    AND task_record_id IS NOT NULL LIMIT 1`;
  return rows.length > 0;
});

/**
 * A shared turn writes only to its answer chat. A
 * prompt that may carry the owner's context only where every human is the owner; an aborted
 * turn nowhere. Run it in the write's transaction.
 */
export const destination = Effect.fn("AvalonAudience.destination")(function* (
  turn: Turn,
  chatId: string,
) {
  if (yield* aborted(turn)) return "aborted" as const;
  const own = yield* turnChat(turn);
  const audience = yield* effectiveAudience(turn);
  if (audience === "shared" && own?.chatId !== chatId) return "elsewhere" as const;
  // A task's chat is its people's: an owner-tier turn the owner didn't start posts there only
  // when everyone it works for is in it, as it reads.
  if (
    audience === "owner_only" &&
    (yield* taskChat(turn.orgId, chatId)) &&
    !(yield* ownerAlone(turn)) &&
    !(yield* behindAllIn(turn, chatId))
  )
    return "outsider" as const;
  if ((yield* promptPrivate(turn)) && !(yield* ownerOnlyChat(turn, chatId)))
    return own?.chatId === chatId ? ("moved" as const) : ("private" as const);
  return "allowed" as const;
});

/** Records what the prompt was built for; shared, once recorded, stays shared. */
export const recordAudience = Effect.fn("AvalonAudience.recordAudience")(function* (
  input: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
  audience: TurnAudience,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_wakeups SET audience = CASE WHEN audience = 'shared' THEN 'shared'
      ELSE ${audience} END
    WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
});

/** A shared turn's lead thread; `AvalonSessions` plans it confined: no file tools. */
export const SHARED_THREAD_PREFIX = STORED_ID.shared;

/** The audience the wake-up's prompt was built for; unrecorded reads as shared. */
export const recordedAudience = Effect.fn("AvalonAudience.recordedAudience")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ audience: string | null }>`
    SELECT audience FROM avalon_wakeups WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}
    ORDER BY wakeup_id`;
  return row?.audience === "owner_only" ? ("owner_only" as const) : ("shared" as const);
});

export const SHARED_OTHER_CHAT =
  "In a chat with other people you read only the chat you were asked in.";
export const OTHERS_CHAT = "You read only chats everyone you are working for here is in.";
export const TASK_CHAT_OUTSIDER =
  "You post in a task's chat only when everyone you are working for here is in it. Nothing was sent.";
export const AUDIENCE_MOVED =
  "Someone else joined this chat while you were working, so nothing was sent.";
/** The one line a tool refused in a chat other people can read answers with. */
export const SHARED_REFUSAL =
  "Nothing was done or saved: other people read this chat, and this needs a chat only owners read.";
/** Why a full session's hook refused a shell, edit, web or sub-agent call: the model reads it. */
export const SESSION_REFUSAL = {
  shared:
    "Blocked: other people can read this chat, so it has no shell. If an owner asked in this group, call avalon_take_private, which moves it to their direct chat with you, where you have one, then say here in one line that you'll answer them there; otherwise say an owner can ask you for it in their own chat with you.",
  aborted:
    "Blocked: someone else joined this chat, so this turn stopped. Ask the owner in their own chat.",
  outside:
    "Not run: this needs the owner's go-ahead. Finish what you can without a shell, then tell them in one line what you'd do and ask if you should. Once they say yes, do it.",
  none: "Blocked: no owner's turn backs this session, so it has no shell. Ask the owner in their own chat.",
  approved:
    "Blocked: this turn only makes the draft the owner approved, so it has no shell, file edits, web fetch or sub-agents.",
} as const;
export const SHARED_ELSEWHERE =
  "In a chat with other people you post only in the chat you were asked in. Nothing was sent.";
export const PRIVATE_DESTINATION =
  "Other people are in that chat, so nothing was sent there. Avalon Flow told the owner.";
export const PRIVATE_UNOPENED =
  "Other people would be in that chat, so it wasn't opened and nothing was sent.";
