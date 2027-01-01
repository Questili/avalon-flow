import { sha256Hex } from "../shortHash.ts";

import {
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonAgentId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonCardAsker } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";

import type { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import type { AvalonStop } from "./AvalonStop.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { historyFloor } from "../chat/sharing.ts";
import { decidersIn, trackDecision } from "../triggers/deferralDecision.ts";
import { standingReminderBody } from "../triggers/standingReminder.ts";
import { abortChatTurns } from "./Audience.ts";
import { actedAlready, didVisibleWork } from "./AvalonEventQueue.ts";
import { cardAudience } from "./LeadDelivery.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";
import { noticeExcerpt, postPrivateNotice } from "./privateNoticeChat.ts";

/** Chat events that answer a person's message, tap or reaction in its chat. */
const CHAT_EVENT_TAGS = ["chat.message", "widget.action", "chat.reaction"] as const;

/** What a person asks with, written by them (`stoppedLines`); a reaction asks nothing. */
const PERSON_ASK_TAGS = ["chat.message", "widget.action"] as const;

/**
 * The line a person hears when a join stopped an agent before it answered them, on every path
 * that stops it (`onPersonJoined`, `AvalonReplyBridge`). `partway`: the turn did something visible.
 * When `groupTitle` is provided, the line goes to the author's private chat and names the group.
 */
export const stoppedByJoinNotice = (partway: boolean, groupTitle?: string | null) => {
  if (groupTitle === undefined)
    return partway
      ? "A reply was interrupted when someone joined. Work already done stays. Send it again for an answer."
      : "What was sent just before someone joined went unanswered. Send it again.";
  const group = noticeExcerpt(groupTitle ?? "") || "your group chat";
  return partway
    ? `A reply in ${group} was interrupted when someone joined. Work already done stays. Send it again for an answer.`
    : `Your message in ${group} went unanswered because someone joined. Send it again.`;
};

/** The fixed line a delegated task's card in a shared chat shows instead of its own. */
const movedCardTitle = (lead: string) => `Moved to your private chat with ${lead}`;

/**
 * Ends the lead threads of chats matching `where`, in the caller's transaction, so no turn after it
 * resumes a model context from before. Returns them for `AvalonIdentity.endAgentThread` after commit.
 */
const endChatThreads = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  where: Statement.Fragment,
) {
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  const rows = yield* sql<{ threadId: string }>`UPDATE avalon_agent_threads SET ended_at = ${at}
    WHERE org_id = ${orgId} AND ended_at IS NULL AND chat_id IS NOT NULL AND ${where}
    RETURNING thread_id AS "threadId"`;
  return rows.map((row) => ThreadId.make(row.threadId));
});

/**
 * In every join's transaction, after `recordJoin`: aborts the running turns there and ends the
 * chat's lead threads; expires waiting events below the history floor; names the tasks agents
 * delegated there, whose cards the caller freezes. The caller must run `finishPersonJoin` before
 * committing, so event expiry and failure lines are durable together.
 */
export const onPersonJoined = Effect.fn("AvalonChatSharing.onPersonJoined")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
  readonly personId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const turns = yield* abortChatTurns(input);
  const threads = yield* endChatThreads(sql, input.orgId, sql`chat_id = ${input.chatId}`);
  const [chat] = yield* sql<{ floor: number | null }>`
    SELECT ${historyFloor(sql, input.orgId, input.chatId)} AS floor`;
  const moved = yield* sql<{ threadId: string; leadName: string }>`
    SELECT DISTINCT json_extract(w.state_json, '$.threadId') AS "threadId",
      a.display_name AS "leadName"
    FROM avalon_widgets w JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
    WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId} AND w.type = 'task'
      AND json_extract(w.state_json, '$.threadId') IS NOT NULL
    ORDER BY 1`;
  if (chat === undefined || chat.floor === null)
    return { turns, threads, expired: [], moved, stopped: [] };
  const heldByAborted = sql`e.state = 'claimed' AND EXISTS (SELECT 1 FROM avalon_wakeups w
    WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id AND w.aborted_at IS NOT NULL)`;
  const asked = sql`e.org_id = ${input.orgId} AND e.tag IN ${sql.in(CHAT_EVENT_TAGS)}
    AND json_extract(e.json, '$.chatId') = ${input.chatId}
    AND EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId') AND m.seq < ${chat.floor})`;
  // Already replied to by a turn this join aborted: answered, so done, never requeued or told.
  yield* sql`UPDATE avalon_events AS e SET state = 'done'
    WHERE ${asked} AND ${heldByAborted} AND e.replied_at IS NOT NULL`;
  // Waiting, failed, or held unanswered by such a turn: no fresh turn answers them where others
  // read. Whoever asked was told when theirs failed, so only the rest are told now.
  const expire = (which: Statement.Fragment) => sql<{ agentId: AvalonAgentId; eventId: string }>`
    UPDATE avalon_events AS e SET state = 'expired' WHERE ${asked} AND ${which}
    RETURNING agent_id AS "agentId", event_id AS "eventId"`;
  const failed = yield* expire(sql`e.state = 'failed'`);
  const cutOff = yield* expire(sql`(e.state = 'queued' OR (${heldByAborted}))`);
  // When show-earlier kept the history floor unchanged, messages at or above the floor stay
  // readable by the newcomer: abort old turns built for the old audience and requeue unanswered
  // events so fresh turns answer for the new audience without dropping them or posting a notice.
  const stillReadable = sql`e.org_id = ${input.orgId} AND e.tag IN ${sql.in(CHAT_EVENT_TAGS)}
    AND json_extract(e.json, '$.chatId') = ${input.chatId}
    AND EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId') AND m.seq >= ${chat.floor})`;
  yield* sql`UPDATE avalon_events AS e SET state = 'done'
    WHERE ${stillReadable} AND ${heldByAborted} AND e.replied_at IS NOT NULL`;
  // What a turn that already acted held stays with it, for `finish` to end.
  const acted = yield* Effect.filter(turns, ({ wakeupId }) =>
    actedAlready({ orgId: input.orgId, wakeupId: AvalonWakeupId.make(wakeupId) }),
  );
  yield* sql`UPDATE avalon_events AS e SET state = 'queued', wakeup_id = NULL
    WHERE ${stillReadable} AND ${heldByAborted} AND e.replied_at IS NULL
      AND e.wakeup_id NOT IN ${sql.in(acted.map((turn) => turn.wakeupId))}`;
  return {
    turns,
    threads,
    expired: [...failed, ...cutOff],
    moved,
    stopped: yield* stoppedLines(sql, input.orgId, cutOff),
  };
});

/** Make the failure line durable with the expiry. Publish it and stop the old run after commit. */
export const finishPersonJoin = Effect.fn("AvalonChatSharing.finishPersonJoin")(function* (
  chat: { readonly orgId: AvalonOrgId; readonly chatId: string },
  join: Effect.Success<ReturnType<typeof onPersonJoined>>,
  services: {
    readonly identity?: AvalonIdentity["Service"];
    readonly stop?: AvalonStop["Service"];
    readonly presence?: AvalonPresence["Service"];
    readonly repo: AvalonChatRepository["Service"];
    readonly hub: AvalonChatHub["Service"];
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const { identity, stop, presence, repo, hub } = services;
  if (join.stopped.length > 0)
    yield* tellStopped({ ...chat, lines: join.stopped }).pipe(
      Effect.provideService(AvalonChatRepository, repo),
      Effect.provideService(AvalonChatHub, hub),
    );
  yield* sql.afterCommit(
    Effect.gen(function* () {
      if (identity !== undefined)
        for (const threadId of join.threads)
          yield* identity.endAgentThread({ orgId: chat.orgId, threadId }).pipe(Effect.ignore);
      if (stop !== undefined && join.turns.length > 0)
        yield* stop.abortTurns(
          chat.orgId,
          join.turns.map((turn) => AvalonWakeupId.make(turn.wakeupId)),
        );
      if (presence !== undefined)
        for (const agentId of new Set(join.expired.map((row) => row.agentId)))
          yield* syncQueued(presence, chat.orgId, agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
    }),
  );
});

/** One private line per affected author whose unanswered message expired on the join. */
const stoppedLines = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  expired: ReadonlyArray<{ readonly eventId: string }>,
) {
  if (expired.length === 0) return [];
  const asked = yield* sql<{
    personId: string;
    messageId: string;
    wakeupId: string | null;
  }>`
    SELECT DISTINCT m.author_person_id AS "personId", m.message_id AS "messageId",
      e.wakeup_id AS "wakeupId"
    FROM avalon_events e JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${orgId} AND e.event_id IN ${sql.in(expired.map((row) => row.eventId))}
      AND e.tag IN ${sql.in(PERSON_ASK_TAGS)} AND m.author_kind = 'human'
      AND m.author_person_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_events answered
        WHERE answered.org_id = m.org_id AND answered.replied_at IS NOT NULL
          AND answered.tag IN ${sql.in(PERSON_ASK_TAGS)}
          AND json_extract(answered.json, '$.messageId') = m.message_id)
    ORDER BY m.author_person_id, m.seq, m.message_id, e.wakeup_id`;
  if (asked.length === 0) return [];
  const byPerson = new Map<string, Array<{ messageId: string; wakeupId: string | null }>>();
  for (const row of asked) {
    const list = byPerson.get(row.personId) ?? [];
    list.push({ messageId: row.messageId, wakeupId: row.wakeupId });
    byPerson.set(row.personId, list);
  }
  const lines: Array<{
    readonly personId: AvalonPersonId;
    readonly messageId: AvalonMessageId;
    readonly partway: boolean;
  }> = [];
  for (const [personId, rows] of [...byPerson.entries()].toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const messageIds = [...new Set(rows.map(({ messageId }) => messageId))].sort();
    let partway = false;
    for (const wakeupId of new Set(rows.map((row) => row.wakeupId))) {
      if (wakeupId === null) continue;
      if (yield* didVisibleWork({ orgId, wakeupId: AvalonWakeupId.make(wakeupId) })) {
        partway = true;
        break;
      }
    }
    const hash = sha256Hex(`${personId}\n${messageIds.join("\n")}`);
    lines.push({
      personId: AvalonPersonId.make(personId),
      messageId: AvalonMessageId.make(`${STORED_ID.joinStopped}${hash}`),
      partway,
    });
  }
  return lines;
});

export const tellStopped = Effect.fn("AvalonChatSharing.tellStopped")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: string;
    readonly lines: ReadonlyArray<{
      readonly personId: AvalonPersonId;
      readonly messageId: AvalonMessageId;
      readonly partway: boolean;
    }>;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const sourceChatId = AvalonChatId.make(input.chatId);
    const [source] = yield* sql<{ kind: string; title: string | null }>`
      SELECT kind, title FROM avalon_chats
      WHERE org_id = ${input.orgId} AND chat_id = ${sourceChatId}`;
    const isGroup = source !== undefined && source.kind !== "direct";
    for (const line of input.lines) {
      yield* postPrivateNotice({
        orgId: input.orgId,
        sourceChatId,
        isGroup,
        personId: line.personId,
        messageId: line.messageId,
        body: isGroup
          ? stoppedByJoinNotice(line.partway, source.title)
          : stoppedByJoinNotice(line.partway),
      });
    }
  },
  Effect.mapError((error) =>
    SqlError.isSqlError(error)
      ? toPersistenceSqlError("AvalonChatSharing.tellStopped")(error)
      : error,
  ),
);

/**
 * In the org removal transaction: aborts turns holding events for the removed person and ends
 * lead threads for the person's direct chats. Marks replied events in aborted turns done before
 * expiring the remaining queued, failed, or aborted claims. Returns what runs after commit.
 */
export const onPersonRemoved = Effect.fn("AvalonChatSharing.onPersonRemoved")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const theirs = sql`(
    (json_extract(e.json, '$.provenance._tag') = 'human'
      AND json_extract(e.json, '$.provenance.personId') = ${input.personId})
    OR json_extract(e.json, '$.origin.personId') = ${input.personId}
    OR (e.tag = 'github' AND json_extract(e.json, '$.askedBy') = ${input.personId})
    OR EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = e.org_id
      AND e.tag IN ('chat.message', 'widget.action')
      AND m.message_id = json_extract(e.json, '$.messageId') AND m.author_kind = 'human'
      AND m.author_person_id = ${input.personId})
    OR EXISTS (SELECT 1 FROM avalon_chats c JOIN avalon_chat_members cm ON cm.org_id = c.org_id
      AND cm.chat_id = c.chat_id
      WHERE c.org_id = e.org_id AND c.kind = 'direct' AND cm.principal_kind = 'person'
        AND cm.person_id = ${input.personId} AND c.chat_id = json_extract(e.json, '$.chatId')))`;
  const turns = yield* sql<{ agentId: AvalonAgentId; wakeupId: string }>`
    UPDATE avalon_wakeups AS w SET aborted_at = ${now}, shared_since = COALESCE(shared_since, ${now})
    WHERE w.org_id = ${input.orgId} AND w.status = 'running' AND w.aborted_at IS NULL
      AND w.settled_at IS NULL
      AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id
        AND e.agent_id = w.agent_id AND e.wakeup_id = w.wakeup_id AND ${theirs})
    RETURNING agent_id AS "agentId", wakeup_id AS "wakeupId"`;
  const heldByAborted = sql`e.state = 'claimed' AND EXISTS (SELECT 1 FROM avalon_wakeups w
    WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id AND w.aborted_at IS NOT NULL)`;
  yield* sql`UPDATE avalon_events AS e SET state = 'done'
    WHERE e.org_id = ${input.orgId} AND ${theirs} AND ${heldByAborted} AND e.replied_at IS NOT NULL`;
  const expired = yield* sql<{ agentId: AvalonAgentId; heldBy: string | null }>`
    UPDATE avalon_events AS e SET state = 'expired'
    WHERE e.org_id = ${input.orgId} AND ${theirs} AND (e.state IN ('queued', 'failed')
      OR (${heldByAborted}))
    RETURNING agent_id AS "agentId", held_by AS "heldBy"`;
  const threads = yield* endChatThreads(
    sql,
    input.orgId,
    sql`chat_id IN (SELECT c.chat_id FROM avalon_chats c JOIN avalon_chat_members cm
      ON cm.org_id = c.org_id AND cm.chat_id = c.chat_id
      WHERE c.org_id = ${input.orgId} AND c.kind = 'direct' AND cm.principal_kind = 'person'
        AND cm.person_id = ${input.personId})`,
  );
  return { turns, threads, expired };
});

/**
 * A moved task's card in the chat it left keeps no words of its own: the fixed line, no model,
 * pull request or error, and closed, so nothing updates it there again.
 */
export const freezeMovedCard = Effect.fn("AvalonChatSharing.freezeMovedCard")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
  readonly threadId: string;
  readonly leadName: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const title = movedCardTitle(input.leadName);
  const rows = yield* sql<{ widgetId: string }>`SELECT widget_id AS "widgetId" FROM avalon_widgets
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} AND type = 'task'
      AND json_extract(state_json, '$.threadId') = ${input.threadId}
      AND (closed_at IS NULL OR json_extract(state_json, '$.title') IS NOT ${title})
    ORDER BY widget_id`;
  for (const row of rows) {
    const found = yield* repo.getWidget({
      orgId: input.orgId,
      widgetId: AvalonWidgetId.make(row.widgetId),
    });
    if (Option.isNone(found)) continue;
    const widget = found.value;
    const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const state = typeof widget.state === "object" && widget.state !== null ? widget.state : {};
    const frozen = yield* repo.updateWidget({
      ...widget,
      // The fixed line replaces the card's own words.
      audience: "chat",
      state: { ...state, title, model: null, pullRequests: [], lastError: null, updatedAt: at },
      awaiting: [],
      expectedRevision: widget.revision,
      closedAt: widget.closedAt ?? at,
      updatedAt: at,
    });
    yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget: frozen });
  }
});

const decodeAsked = Schema.decodeUnknownOption(Schema.Struct({ askedBy: AvalonCardAsker }));

/**
 * What of a room's own standing card a join may show: that it exists, who asked, and when it
 * next fires; no title, words or earlier run. Undefined for a reminder already fired.
 */
const standingCard = (type: string, state: unknown) => {
  const asked = Option.getOrUndefined(decodeAsked(state))?.askedBy;
  if (asked === undefined || typeof state !== "object" || state === null) return undefined;
  const who = asked.left === true ? "someone who has left" : asked.name;
  if (type === "deferral")
    return {
      state: { ...state, title: "", text: "" },
      body: standingReminderBody(who),
    };
  if (type === "scheduled_task")
    return {
      state: { ...state, title: "", lastRun: null },
      body: `A routine ${who} set runs here.`,
    };
  return undefined;
};

/** Cards of reminders, deferrals and scheduled tasks: the owner's, or a shared chat's own. */
const OWNER_CARDS = ["deferral", "reminder", "scheduled_task"];

/**
 * After a join, the chat's open cards from below its history floor stop taking taps there: the
 * owner's reminder, deferral and scheduled-task cards move to the owner chat of the lead they fire
 * with, on a new line there, and the rest close. Approval cards stay with their signed flow; task
 * cards freeze and follow their task (`freezeMovedCard`).
 */
export const settleCards = Effect.fn("AvalonChatSharing.settleCards")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const [chat] = yield* sql<{ from: number | null }>`
    SELECT ${historyFloor(sql, input.orgId, input.chatId)} AS "from"`;
  if (chat === undefined || chat.from === null) return;
  const nowMs = yield* Clock.currentTimeMillis;
  // Settle pending card_tap deliveries below the floor so sweep never reopens or posts option words.
  yield* sql`UPDATE avalon_lead_deliveries AS d
    SET status = 'delivered', updated_at = ${nowMs}
    WHERE d.org_id = ${input.orgId} AND d.chat_id = ${input.chatId}
      AND d.kind = 'card_tap' AND d.status = 'pending'
      AND (
        EXISTS (SELECT 1 FROM avalon_widgets w
          JOIN avalon_messages anchor ON anchor.org_id = w.org_id AND anchor.message_id = w.message_id
          WHERE w.org_id = d.org_id AND w.widget_id = d.widget_id AND anchor.seq < ${chat.from})
        OR EXISTS (SELECT 1 FROM avalon_events e
          JOIN avalon_messages tap ON tap.org_id = e.org_id
            AND tap.message_id = json_extract(e.json, '$.messageId')
          WHERE e.org_id = d.org_id AND e.event_id = d.event_id AND tap.seq < ${chat.from})
      )`;
  const rows = yield* sql<{ widgetId: string; type: string; body: string; beforeSharing: number }>`
    SELECT w.widget_id AS "widgetId", w.type, m.body,
      m.seq < c.shared_from_seq AS "beforeSharing"
    FROM avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId} AND w.closed_at IS NULL
      AND m.seq < ${chat.from} AND w.type NOT IN ('approval', 'task')
      AND NOT EXISTS (SELECT 1 FROM avalon_connection_asks ca
        WHERE ca.org_id = w.org_id AND ca.widget_id = w.widget_id AND ca.state = 'sending')
    ORDER BY m.seq, w.widget_id`;
  if (rows.length === 0) return;
  const lead = yield* liveLead(sql, input.orgId, {
    chatId: input.chatId,
    prefer: CHIEF_OF_STAFF_DOMAIN,
  });
  const at = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
  for (const row of rows) {
    const widgetId = AvalonWidgetId.make(row.widgetId);
    const found = yield* repo.getWidget({ orgId: input.orgId, widgetId });
    if (Option.isNone(found)) continue;
    const widget = found.value;
    const audience = cardAudience(widget.state);
    // A room's own standing reminder or routine is everyone's there; one already fired is past.
    const standing = audience === "chat" ? standingCard(row.type, widget.state) : undefined;
    if (
      lead !== undefined &&
      OWNER_CARDS.includes(row.type) &&
      (audience === "owner" || standing !== undefined)
    ) {
      const to = standing === undefined ? lead.ownerChatId : AvalonChatId.make(input.chatId);
      // A fresh line per floor: a later join re-anchors it again.
      const messageId = AvalonMessageId.make(`${row.widgetId}:moved:${chat.from}`);
      // The original reminder stays behind the first join's history floor.
      const bareReminder =
        standing !== undefined && row.type === "deferral" && row.beforeSharing === 1;
      if (bareReminder && Option.isSome(yield* repo.getMessage({ orgId: input.orgId, messageId })))
        continue;
      const line = yield* repo.insertMessage({
        orgId: input.orgId,
        chatId: to,
        audience,
        messageId,
        author: { _tag: "system" },
        kind: "system",
        body: standing?.body ?? row.body,
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: at,
        editedAt: null,
      });
      if (bareReminder) {
        yield* hub.publish({ type: "message.posted", orgId: input.orgId, message: line });
        continue;
      }
      yield* sql`UPDATE avalon_widgets SET chat_id = ${to}, message_id = ${line.messageId}
        WHERE org_id = ${input.orgId} AND widget_id = ${widgetId}`;
      yield* sql`UPDATE avalon_waiting SET chat_id = ${to}
        WHERE org_id = ${input.orgId} AND widget_id = ${widgetId} AND resolved_at IS NULL`;
      const placed = yield* repo.getWidget({ orgId: input.orgId, widgetId });
      // A decision goes with its card, to whoever may answer it there.
      const found =
        Option.isNone(placed) || placed.value.awaiting.length === 0 || row.type !== "deferral"
          ? placed
          : Option.some(
              yield* repo.updateWidget({
                ...placed.value,
                audience,
                awaiting: yield* decidersIn(input.orgId, to),
                expectedRevision: placed.value.revision,
                updatedAt: at,
              }),
            );
      if (Option.isSome(found) && row.type === "deferral")
        yield* trackDecision(found.value, at, hub.publish);
      // Its words and earlier results stay behind the floor they were written under.
      const moved =
        standing === undefined || Option.isNone(found)
          ? found
          : Option.some(
              yield* repo.updateWidget({
                ...found.value,
                audience: "chat",
                state: standing.state,
                expectedRevision: found.value.revision,
                updatedAt: at,
              }),
            );
      yield* hub.publish({ type: "message.posted", orgId: input.orgId, message: line });
      if (Option.isSome(moved))
        yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget: moved.value });
      continue;
    }
    const closed = yield* repo.updateWidget({
      ...widget,
      // Closing writes no words.
      audience: "chat",
      awaiting: [],
      expectedRevision: widget.revision,
      closedAt: at,
      updatedAt: at,
    });
    for (const item of yield* repo.waitingForWidget(closed))
      if (yield* repo.resolveWaiting({ ...item, resolution: "closed", resolvedAt: at })) {
        const resolved = yield* repo.getWaiting(item);
        if (Option.isSome(resolved))
          yield* hub.publish({ type: "waiting.updated", orgId: input.orgId, item: resolved.value });
      }
    yield* hub.publish({ type: "widget.updated", orgId: input.orgId, widget: closed });
  }
});
