import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import {
  AvalonAgentId,
  AvalonEventId,
  AvalonMessageId,
  type AvalonChatId,
  type AvalonEvent,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { keyMessageSourceKey } from "../chat/keySent.ts";
import { HOUR_MS } from "../durations.ts";
import { selectAnswerers, speakerOrder } from "../floor/AvalonFloor.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { AvalonPresence, queueLabel } from "../reply/AvalonPresence.ts";
import { shortHash } from "../shortHash.ts";
import { rememberNoTurn } from "../agentReasons/turnWrites.ts";
import { teammatesLimited } from "./AvalonBudget.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import * as LeadAccess from "./LeadAccess.ts";
import { codingAgentSource, storedStamp } from "./OutsideContent.ts";
import { noticeExcerpt, postPrivateNotice } from "./privateNoticeChat.ts";
import * as Reach from "./Reach.ts";
import { retiredAgentNotice, retiredNoticeId } from "./Retirement.ts";
import { retryTyped } from "./typedRetry.ts";

export const UNANSWERED_NOTICE_PREFIX = STORED_ID.unanswered;
const LIMIT_ID = STORED_ID.dmLimitDash;
const LIMIT_NOTICE =
  "Your message wasn't answered because you've reached your daily limit for agent turns.";

export type UnansweredReason =
  | { readonly kind: "recovery" | "limit" | "no_memory" }
  | { readonly kind: "restricted" | "retired"; readonly agentName: string }
  | { readonly kind: "stopped"; readonly stoppedBy?: string | undefined };

/**
 * The event a person's message or tap wakes a lead with. Every field comes from the stored
 * message, so a replay, or a writer outside this process, enqueues byte-identical JSON.
 */
export const wakeEvent = (
  message: AvalonMessage,
  agentId: AvalonAgentId,
  actionId: string | undefined,
): AvalonEvent & { readonly dedupeKey: string } => {
  const prefix = message.kind === "widget_action" ? "widget-action" : "chat-message";
  const dedupeKey = `${prefix}:${message.messageId}:${agentId}`;
  // The memory writer accepts only [a-zA-Z0-9_-] in event ids, so hash the readable key.
  const eventId = AvalonEventId.make(`${prefix}-${shortHash(dedupeKey, 32)}`);
  const base = {
    orgId: message.orgId,
    eventId,
    agentId,
    receivedAt: DateTime.makeUnsafe(message.createdAt),
    dedupeKey,
    provenance: message.author,
    chatId: message.chatId,
    messageId: message.messageId,
  };
  return actionId === undefined
    ? { ...base, _tag: "chat.message" }
    : { ...base, _tag: "widget.action", actionId };
};

const unansweredBody = (
  reason: UnansweredReason,
  source: {
    readonly kind: string;
    readonly title: string | null;
    readonly body: string;
    readonly messageKind: string;
  },
) => {
  const direct = source.kind === "direct";
  const explanation = (() => {
    switch (reason.kind) {
      case "retired":
        return direct
          ? retiredAgentNotice(reason.agentName)
          : "The group's agents have been retired.";
      case "restricted":
        return direct
          ? "Your message wasn't answered because this agent can no longer receive messages from you."
          : `${noticeExcerpt(reason.agentName)} can no longer receive messages from you in that group.`;
      case "recovery":
        return direct
          ? "Your message wasn't answered because Avalon Flow couldn't recover it after restarting."
          : "Avalon Flow couldn't recover it after restarting.";
      case "limit":
        return direct ? LIMIT_NOTICE : "You've reached today's limit for agent replies.";
      case "no_memory":
        return direct
          ? "Your message wasn't answered because this server has no memory repository set up for its agents."
          : "This server has no memory repository set up for its agents.";
      case "stopped":
        return direct
          ? reason.stoppedBy
            ? `Your message wasn't answered because ${noticeExcerpt(reason.stoppedBy)} stopped replies.`
            : "Your message wasn't answered because replies were stopped."
          : reason.stoppedBy
            ? `${noticeExcerpt(reason.stoppedBy)} stopped replies.`
            : "Replies were stopped.";
    }
  })();
  if (direct) return explanation;
  const group = noticeExcerpt(source.title ?? "") || "your group chat";
  const excerpt = source.messageKind === "text" ? noticeExcerpt(source.body) : "";
  const message =
    excerpt !== ""
      ? `Your message “${excerpt}”`
      : source.messageKind === "widget_action"
        ? "Your tap"
        : "Your message";
  return `${message} in ${group} went unanswered. ${explanation}`;
};

export const unansweredNotice = Effect.fn("AvalonChatWake.unansweredNotice")(function* (
  message: Pick<AvalonMessage, "orgId" | "chatId" | "messageId"> & {
    readonly personId: AvalonPersonId;
    readonly body?: string;
    readonly kind?: string;
  },
  noticeId: AvalonMessageId,
  reason: UnansweredReason,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const { orgId, personId } = message;
      const [source] = yield* sql<{
        kind: string;
        title: string | null;
        body: string | null;
        messageKind: string | null;
      }>`
        SELECT c.kind, c.title, substr(m.body, 1, 240) AS body, m.kind AS "messageKind"
        FROM avalon_chats c
        LEFT JOIN avalon_messages m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.message_id = ${message.messageId} AND m.author_kind = 'human'
          AND m.author_person_id = ${personId} AND m.status = 'posted'
        WHERE c.org_id = ${orgId} AND c.chat_id = ${message.chatId} AND c.archived_at IS NULL`;
      if (source === undefined) return;
      yield* postPrivateNotice({
        orgId,
        sourceChatId: message.chatId,
        isGroup: source.kind !== "direct",
        personId,
        messageId: noticeId,
        body: unansweredBody(reason, {
          kind: source.kind,
          title: source.title,
          body: source.body ?? message.body ?? "",
          messageKind: source.messageKind ?? message.kind ?? "text",
        }),
        replyTo: reason.kind !== "retired" ? message.messageId : null,
      });
    }),
  );
});

export const showQueuedLine = Effect.fn("AvalonChatWake.showQueued")(
  function* (
    presence: Option.Option<AvalonPresence["Service"]>,
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    agentId: AvalonAgentId,
  ) {
    if (Option.isNone(presence)) return;
    const sql = yield* SqlClient.SqlClient;
    const label = yield* queueLabel(orgId, agentId, chatId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    yield* presence.value.queued(orgId, chatId, agentId, label, yield* Clock.currentTimeMillis);
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon queue line failed", { cause })),
);

export const admitTeammateTurn = Effect.fn("AvalonChatWake.admitted")(function* (
  message: AvalonMessage,
  personId: AvalonPersonId,
  target: { readonly agentId: AvalonAgentId; readonly name: string; readonly direct: boolean },
  dedupeKey: string,
  options: {
    readonly dailyTurns: number;
    readonly cardTap?: boolean;
    readonly catchingUp?: boolean;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const cardTap = options.cardTap ?? false;
  const catchingUp = options.catchingUp ?? false;
  const noticeServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(AvalonChatRepository, repo),
      Context.add(AvalonChatHub, hub),
    ),
  );
  const pair = { orgId: message.orgId, agentId: target.agentId, personId };
  const known = yield* sql`SELECT 1 FROM avalon_events
    WHERE org_id = ${message.orgId} AND dedupe_key = ${dedupeKey} LIMIT 1`;
  if (known.length > 0) return null;
  const access = Effect.provideService(SqlClient.SqlClient, sql);
  const blocked = (
    rule: "wake.reach" | "cap.teammate_turns",
    detail?: "silent" | "notice_direct" | "notice_group",
  ) =>
    AvalonBlocks.record({
      ...pair,
      chatId: message.chatId,
      attempted: "turn",
      place: "teammate",
      rule,
      detail,
    }).pipe(access);
  if (
    !(yield* Reach.reaches(message.orgId, Reach.person(personId), Reach.agent(target.agentId)).pipe(
      access,
    ))
  ) {
    yield* rememberNoTurn(message, "reach_restricted").pipe(access);
    yield* blocked("wake.reach");
    if (catchingUp)
      yield* unansweredNotice(
        { ...message, personId },
        AvalonMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId),
        { kind: "restricted", agentName: target.name },
      ).pipe(noticeServices);
    return "not_allowed";
  }
  const used = yield* LeadAccess.recentTurns({
    ...pair,
    now: yield* Clock.currentTimeMillis,
  }).pipe(access);
  if (used.turns < options.dailyTurns || !(yield* teammatesLimited(message.orgId).pipe(access)))
    return null;
  yield* rememberNoTurn(message, "person_turn_limit").pipe(access);
  if (cardTap) {
    yield* blocked("cap.teammate_turns", "silent");
    return "limit";
  }
  if (catchingUp) {
    yield* unansweredNotice(
      { ...message, personId },
      AvalonMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId),
      { kind: "limit" },
    ).pipe(noticeServices);
    yield* blocked("cap.teammate_turns", target.direct ? "notice_direct" : "notice_group");
    return LIMIT_NOTICE;
  }
  const [chatRow] = target.direct
    ? []
    : yield* sql<{ title: string | null }>`SELECT title FROM avalon_chats
        WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId}`;
  const group = noticeExcerpt(chatRow?.title ?? "") || "your group chat";
  const body = target.direct
    ? `${target.name} has answered as much as it can for you today and didn't see your last message. Send it again later.`
    : `Your message in ${group} went unanswered: you've reached today's limit for agent replies.`;
  const now = yield* Clock.currentTimeMillis;
  const posted = yield* postPrivateNotice({
    orgId: message.orgId,
    sourceChatId: message.chatId,
    isGroup: !target.direct,
    personId,
    messageId: AvalonMessageId.make(
      `${LIMIT_ID}${shortHash(`${personId}:${message.chatId}:${used.oldestAt}:${now}`, 32)}`,
    ),
    body,
    recordBlock: false,
    allowTarget: (targetChatId) =>
      sql<{ at: string }>`SELECT created_at AS at FROM avalon_messages
        WHERE org_id = ${message.orgId} AND chat_id = ${targetChatId} AND author_kind = 'system'
          AND substr(message_id, 1, ${LIMIT_ID.length}) = ${LIMIT_ID} AND body = ${body}
        ORDER BY seq DESC LIMIT 1`.pipe(
        Effect.map(([said]) => said === undefined || now - Date.parse(said.at) >= HOUR_MS),
      ),
  }).pipe(noticeServices);
  yield* blocked(
    "cap.teammate_turns",
    posted ? (target.direct ? "notice_direct" : "notice_group") : "silent",
  );
  return body;
});

export const enqueueWakeEvent = (
  sql: SqlClient.SqlClient,
  queue: AvalonEventQueue["Service"],
  event: AvalonEvent,
) =>
  (event._tag === "chat.message"
    ? sql.withTransaction(
        sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
          SELECT org_id, ${event.eventId}, outside_from FROM avalon_event_outside
          WHERE org_id = ${event.orgId} AND event_id = ${keyMessageSourceKey(event.messageId)}
          ON CONFLICT (org_id, event_id) DO NOTHING`.pipe(Effect.andThen(queue.enqueue(event))),
      )
    : queue.enqueue(event)
  ).pipe(
    Effect.map((result) => (result.duplicate ? ("duplicate" as const) : ("queued" as const))),
    Effect.catchTags({
      AvalonEventQueueRetiredAgent: () => Effect.succeed("refused" as const),
      AvalonEventQueueUnknownAgent: () => Effect.succeed("refused" as const),
      AvalonEventQueueUnknownEvent: () => Effect.succeed("refused" as const),
      AvalonEventQueueConflict: (error) =>
        Effect.logWarning("Avalon chat wake-up conflicts with a stored event", error).pipe(
          Effect.as("refused" as const),
        ),
    }),
  );

export const retiredLeadInChat = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) =>
  sql<{ agentId: string; name: string }>`SELECT a.agent_id AS "agentId", a.display_name AS name
    FROM avalon_chat_members m
    JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
      AND a.role = 'lead' AND a.retired_at IS NOT NULL
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId}
      AND m.principal_kind = 'agent' AND m.left_at IS NULL
    ORDER BY a.agent_id LIMIT 1`.pipe(
    Effect.map((rows) => rows[0]),
    Effect.mapError(toPersistenceSqlError("AvalonChatWake.retiredNotice")),
  );

export const answerersForMessage = Effect.fn("AvalonChatWake.answerersForMessage")(function* (
  message: Pick<AvalonMessage, "orgId" | "chatId" | "mentions" | "author" | "replyTo">,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chatMeta] = yield* sql<{
    kind: string;
    teamId: string | null;
    defaultAnswerer: number;
  }>`SELECT kind, team_id AS "teamId", default_answerer AS "defaultAnswerer"
    FROM avalon_chats
    WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND archived_at IS NULL`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonChatWake.chatMeta")),
  );
  if (chatMeta === undefined) return { chatMeta: undefined, targets: [] as const };
  const agents = yield* sql<{
    agentId: string;
    memberId: string;
    name: string | null;
    ownerPersonId: string;
    kind: string;
  }>`
    SELECT a.agent_id AS "agentId", m.member_id AS "memberId", l.name,
      a.owner_person_id AS "ownerPersonId", c.kind
    FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'agent' AND m.left_at IS NULL
    JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id AND a.retired_at IS NULL
    LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE c.org_id = ${message.orgId} AND c.chat_id = ${message.chatId} AND c.archived_at IS NULL
    ORDER BY ${speakerOrder(sql)}`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonChatWake.leads")),
  );
  const selected = yield* selectAnswerers(
    sql,
    message,
    chatMeta.kind,
    chatMeta.defaultAnswerer !== 0,
    agents,
  ).pipe(Effect.mapError(toPersistenceSqlError("AvalonChatWake.mentions")));
  if (selected === null) return { chatMeta: undefined, targets: [] as const };
  const targets = selected.flatMap((agent) =>
    agent.name === null ? [] : [{ ...agent, name: agent.name }],
  );
  return { chatMeta, targets };
});

/**
 * The single server rule for who answers a person's message and queueing their wake-up events.
 * Runs inside the send transaction (and idempotently on restart catch-up).
 * Named agents answer; when nobody is named, the group's default answerer answers unless the group
 * has `default_answerer = 0` (no default answerer). Direct chats always wake their agent.
 */
export const queueForMessage = Effect.fn("AvalonChatWake.queueForMessage")(function* (
  message: AvalonMessage,
  options: {
    readonly dailyTurns: number;
    readonly actionId?: string | undefined;
    readonly catchingUp?: boolean;
  },
) {
  if (message.author._tag !== "human" || message.status !== "posted") return [] as AvalonAgentId[];
  if (message.kind !== "text" && message.kind !== "widget_action") return [] as AvalonAgentId[];
  if (message.origin !== undefined) return [] as AvalonAgentId[];
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const queue = yield* AvalonEventQueue;
  const catchingUp = options.catchingUp ?? false;
  const noticeServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(AvalonChatRepository, repo),
      Context.add(AvalonChatHub, hub),
    ),
  );
  const { chatMeta, targets } = yield* answerersForMessage(message);
  if (chatMeta === undefined) return [] as AvalonAgentId[];
  if (!catchingUp && message.kind === "text" && (yield* retryTyped(message)))
    return [] as AvalonAgentId[];
  if (targets.length === 0) {
    if (chatMeta.kind === "direct" || (catchingUp && chatMeta.defaultAnswerer !== 0)) {
      const retired = yield* retiredLeadInChat(sql, message.orgId, message.chatId);
      if (retired !== undefined) {
        yield* rememberNoTurn(message, "agent_retired").pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        yield* unansweredNotice(
          { ...message, personId: message.author.personId },
          retiredNoticeId(message.messageId),
          { kind: "retired", agentName: retired.name },
        ).pipe(noticeServices);
      }
    }
    return [] as AvalonAgentId[];
  }
  const queuedAgents: Array<AvalonAgentId> = [];
  const personId = message.author.personId;
  for (const target of targets) {
    const agentId = AvalonAgentId.make(target.agentId);
    const event = wakeEvent(message, agentId, options.actionId);
    const dedupeKey = event.dedupeKey;
    if (
      catchingUp &&
      (yield* sql`SELECT 1 FROM avalon_events
        WHERE org_id = ${event.orgId} AND dedupe_key = ${dedupeKey}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonChatWake.dedupeCheck")),
      )).length > 0
    )
      continue;
    const isOwner = yield* ownerLevel(message.orgId, personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed(() => false),
    );
    const queued = isOwner
      ? yield* enqueueWakeEvent(sql, queue, event)
      : yield* sql
          .withTransaction(
            admitTeammateTurn(
              message,
              personId,
              { agentId, name: target.name, direct: target.kind === "direct" },
              dedupeKey,
              { dailyTurns: options.dailyTurns, catchingUp },
            ).pipe(
              Effect.flatMap((refusal) => {
                if (refusal === null) return enqueueWakeEvent(sql, queue, event);
                if (event._tag !== "chat.message" || target.kind !== "direct")
                  return Effect.succeed("refused" as const);
                return storedStamp(event.orgId, event.eventId).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.flatMap((source) =>
                    source?.startsWith(codingAgentSource("")) === true
                      ? queue.enqueue(event, { refusal }).pipe(Effect.as("refused" as const))
                      : Effect.succeed("refused" as const),
                  ),
                );
              }),
            ),
          )
          .pipe(Effect.mapError(toPersistenceSqlError("AvalonChatWake.admitted")));
    if (queued === "queued") queuedAgents.push(agentId);
  }
  return queuedAgents;
});
