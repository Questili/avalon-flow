import * as KinBlocks from "../blocks/KinBlocks.ts";
import {
  KIN_TEAM_ROOM_TEAM_ID,
  KinAgentId,
  KinEventId,
  KinMessageId,
  type KinChatId,
  type KinEvent,
  type KinMessage,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { keyMessageSourceKey } from "../chat/keySent.ts";
import { HOUR_MS } from "../durations.ts";
import { speakerOrder } from "../floor/KinFloor.ts";
import { mayActAsOwner } from "../people/KinAccess.ts";
import { KinPresence, queueLabel } from "../reply/KinPresence.ts";
import { shortHash } from "../shortHash.ts";
import { rememberNoTurn } from "../why/turnWrites.ts";
import { teammatesLimited } from "./KinBudget.ts";
import { KinEventQueue } from "./KinEventQueue.ts";
import * as LeadAccess from "./LeadAccess.ts";
import { codingAgentSource, storedStamp } from "./OutsideContent.ts";
import { ensurePrivateNoticeChat, noticeExcerpt } from "./privateNoticeChat.ts";
import * as Reach from "./Reach.ts";
import { retiredAgentNotice, retiredNoticeId } from "./Retirement.ts";

export const UNANSWERED_NOTICE_PREFIX = "kin-unanswered:";
const LIMIT_ID = "kin-dm-limit-";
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
  message: KinMessage,
  agentId: KinAgentId,
  actionId: string | undefined,
): KinEvent & { readonly dedupeKey: string } => {
  const prefix = message.kind === "widget_action" ? "widget-action" : "chat-message";
  const dedupeKey = `${prefix}:${message.messageId}:${agentId}`;
  // The memory writer accepts only [a-zA-Z0-9_-] in event ids, so hash the readable key.
  const eventId = KinEventId.make(`${prefix}-${shortHash(dedupeKey, 32)}`);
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
          ? "Your message wasn't answered because Kin couldn't recover it after restarting."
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

export const unansweredNotice = Effect.fn("KinChatWake.unansweredNotice")(function* (
  message: Pick<KinMessage, "orgId" | "chatId" | "messageId"> & {
    readonly personId: KinPersonId;
    readonly body?: string;
    readonly kind?: string;
  },
  noticeId: KinMessageId,
  reason: UnansweredReason,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const { orgId, personId } = message;
      if (Option.isSome(yield* repo.getMessage({ orgId, messageId: noticeId }))) return;
      const [source] = yield* sql<{
        kind: string;
        title: string | null;
        body: string | null;
        messageKind: string | null;
      }>`
        SELECT c.kind, c.title, substr(m.body, 1, 240) AS body, m.kind AS "messageKind"
        FROM kin_chats c
        LEFT JOIN kin_messages m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.message_id = ${message.messageId} AND m.author_kind = 'human'
          AND m.author_person_id = ${personId} AND m.status = 'posted'
        WHERE c.org_id = ${orgId} AND c.chat_id = ${message.chatId} AND c.archived_at IS NULL`;
      if (source === undefined) return;
      const targetChatId =
        source.kind === "direct"
          ? message.chatId
          : yield* ensurePrivateNoticeChat({
              orgId,
              sourceChatId: message.chatId,
              personId,
            });
      if (targetChatId === undefined) {
        yield* KinBlocks.record({
          orgId,
          personId,
          chatId: message.chatId,
          attempted: "notice",
          place: "teammate",
          rule: "wake.reach",
        });
        return;
      }
      const notice = yield* repo.insertMessage({
        orgId,
        chatId: targetChatId,
        audience: "chat",
        messageId: noticeId,
        author: { _tag: "system" },
        kind: "system",
        body: unansweredBody(reason, {
          kind: source.kind,
          title: source.title,
          body: source.body ?? message.body ?? "",
          messageKind: source.messageKind ?? message.kind ?? "text",
        }),
        intent: null,
        mentions: [],
        replyTo:
          targetChatId === message.chatId && reason.kind !== "retired" ? message.messageId : null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: DateTime.formatIso(yield* DateTime.now),
        editedAt: null,
      });
      yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId, message: notice }));
    }),
  );
});

export const showQueuedLine = Effect.fn("KinChatWake.showQueued")(
  function* (
    presence: Option.Option<KinPresence["Service"]>,
    orgId: KinOrgId,
    chatId: KinChatId,
    agentId: KinAgentId,
  ) {
    if (Option.isNone(presence)) return;
    const sql = yield* SqlClient.SqlClient;
    const label = yield* queueLabel(orgId, agentId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    yield* presence.value.queued(orgId, chatId, agentId, label, yield* Clock.currentTimeMillis);
  },
  Effect.catchCause((cause) => Effect.logWarning("Kin queue line failed", { cause })),
);

export const admitTeammateTurn = Effect.fn("KinChatWake.admitted")(function* (
  message: KinMessage,
  personId: KinPersonId,
  target: { readonly agentId: KinAgentId; readonly name: string; readonly direct: boolean },
  dedupeKey: string,
  options: {
    readonly dailyTurns: number;
    readonly cardTap?: boolean;
    readonly catchingUp?: boolean;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const cardTap = options.cardTap ?? false;
  const catchingUp = options.catchingUp ?? false;
  const noticeServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(KinChatRepository, repo),
      Context.add(KinChatHub, hub),
    ),
  );
  const pair = { orgId: message.orgId, agentId: target.agentId, personId };
  const known = yield* sql`SELECT 1 FROM kin_events
    WHERE org_id = ${message.orgId} AND dedupe_key = ${dedupeKey} LIMIT 1`;
  if (known.length > 0) return null;
  const access = Effect.provideService(SqlClient.SqlClient, sql);
  const blocked = (
    rule: "wake.reach" | "cap.teammate_turns",
    detail?: "silent" | "notice_direct" | "notice_group",
  ) =>
    KinBlocks.record({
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
        KinMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId),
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
      KinMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId),
      { kind: "limit" },
    ).pipe(noticeServices);
    yield* blocked("cap.teammate_turns", target.direct ? "notice_direct" : "notice_group");
    return LIMIT_NOTICE;
  }
  const targetChatId = target.direct
    ? message.chatId
    : yield* ensurePrivateNoticeChat({
        orgId: message.orgId,
        sourceChatId: message.chatId,
        personId,
      }).pipe(noticeServices);
  const [chatRow] = target.direct
    ? []
    : yield* sql<{ title: string | null }>`SELECT title FROM kin_chats
        WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId}`;
  const group = noticeExcerpt(chatRow?.title ?? "") || "your group chat";
  const body = target.direct
    ? `${target.name} has answered as much as it can for you today and didn't see your last message. Send it again later.`
    : `Your message in ${group} went unanswered: you've reached today's limit for agent replies.`;
  if (targetChatId === undefined) {
    yield* blocked("cap.teammate_turns", "silent");
    return body;
  }
  const now = yield* Clock.currentTimeMillis;
  const [said] = yield* sql<{ at: string }>`SELECT created_at AS at FROM kin_messages
    WHERE org_id = ${message.orgId} AND chat_id = ${targetChatId} AND author_kind = 'system'
      AND substr(message_id, 1, ${LIMIT_ID.length}) = ${LIMIT_ID} AND body = ${body}
    ORDER BY seq DESC LIMIT 1`;
  if (said !== undefined && now - Date.parse(said.at) < HOUR_MS) {
    yield* blocked("cap.teammate_turns", "silent");
    return body;
  }
  const messageId = KinMessageId.make(
    `${LIMIT_ID}${shortHash(`${personId}:${message.chatId}:${used.oldestAt}:${now}`, 32)}`,
  );
  if (Option.isSome(yield* repo.getMessage({ orgId: message.orgId, messageId }))) {
    yield* blocked("cap.teammate_turns", "silent");
    return body;
  }
  const notice = yield* repo.insertMessage({
    orgId: message.orgId,
    chatId: targetChatId,
    audience: "chat",
    messageId,
    author: { _tag: "system" },
    kind: "system",
    body,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: DateTime.formatIso(yield* DateTime.now),
    editedAt: null,
  });
  yield* blocked("cap.teammate_turns", target.direct ? "notice_direct" : "notice_group");
  yield* sql.afterCommit(
    hub.publish({ type: "message.posted", orgId: message.orgId, message: notice }),
  );
  return body;
});

export const enqueueWakeEvent = (
  sql: SqlClient.SqlClient,
  queue: KinEventQueue["Service"],
  event: KinEvent,
) =>
  (event._tag === "chat.message"
    ? sql.withTransaction(
        sql`INSERT INTO kin_event_outside (org_id, event_id, outside_from)
          SELECT org_id, ${event.eventId}, outside_from FROM kin_event_outside
          WHERE org_id = ${event.orgId} AND event_id = ${keyMessageSourceKey(event.messageId)}
          ON CONFLICT (org_id, event_id) DO NOTHING`.pipe(Effect.andThen(queue.enqueue(event))),
      )
    : queue.enqueue(event)
  ).pipe(
    Effect.map((result) => (result.duplicate ? ("duplicate" as const) : ("queued" as const))),
    Effect.catchTags({
      KinEventQueueRetiredAgent: () => Effect.succeed("refused" as const),
      KinEventQueueUnknownAgent: () => Effect.succeed("refused" as const),
      KinEventQueueUnknownEvent: () => Effect.succeed("refused" as const),
      KinEventQueueConflict: (error) =>
        Effect.logWarning("Kin chat wake-up conflicts with a stored event", error).pipe(
          Effect.as("refused" as const),
        ),
    }),
  );

/**
 * The single server rule for who answers a person's message and queueing their wake-up events.
 * Runs inside the send transaction (and idempotently on restart catch-up).
 * Named agents answer; when none are named, the group's default answerer answers unless the group
 * has `default_answerer = 0` (no default answerer). Direct chats always wake their agent.
 */
export const queueForMessage = Effect.fn("KinChatWake.queueForMessage")(function* (
  message: KinMessage,
  options: {
    readonly dailyTurns: number;
    readonly actionId?: string | undefined;
    readonly catchingUp?: boolean;
  },
) {
  if (message.author._tag !== "human" || message.status !== "posted") return [] as KinAgentId[];
  if (message.kind !== "text" && message.kind !== "widget_action") return [] as KinAgentId[];
  if (message.origin !== undefined) return [] as KinAgentId[];
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const queue = yield* KinEventQueue;
  const catchingUp = options.catchingUp ?? false;
  const noticeServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(KinChatRepository, repo),
      Context.add(KinChatHub, hub),
    ),
  );
  const [chatMeta] = yield* sql<{
    kind: string;
    teamId: string | null;
    defaultAnswerer: number;
  }>`SELECT kind, team_id AS "teamId", default_answerer AS "defaultAnswerer"
    FROM kin_chats
    WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND archived_at IS NULL`.pipe(
    Effect.mapError(toPersistenceSqlError("KinChatWake.chatMeta")),
  );
  if (chatMeta === undefined || chatMeta.teamId === KIN_TEAM_ROOM_TEAM_ID)
    return [] as KinAgentId[];
  const leads = yield* sql<{
    agentId: string;
    memberId: string;
    name: string;
    ownerPersonId: string;
    kind: string;
  }>`
    SELECT l.agent_id AS "agentId", m.member_id AS "memberId", l.name,
      a.owner_person_id AS "ownerPersonId", c.kind FROM kin_leads l
    JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
    JOIN kin_chats c ON c.org_id = l.org_id AND c.chat_id = ${message.chatId}
      AND c.archived_at IS NULL
    JOIN kin_chat_members m ON m.org_id = l.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'agent' AND m.agent_id = l.agent_id AND m.left_at IS NULL
    WHERE l.org_id = ${message.orgId}
    ORDER BY ${speakerOrder(sql)}`.pipe(
    Effect.mapError(toPersistenceSqlError("KinChatWake.leads")),
  );
  const mentioned = leads.filter((lead) =>
    message.mentions.some((memberId) => memberId === lead.memberId),
  );
  const targets =
    mentioned.length > 0
      ? mentioned
      : chatMeta.kind === "direct" || chatMeta.defaultAnswerer !== 0
        ? leads.slice(0, 1)
        : [];
  if (targets.length === 0) {
    if (chatMeta.kind === "direct" || (catchingUp && chatMeta.defaultAnswerer !== 0)) {
      const [retired] = yield* sql<{ name: string }>`SELECT a.display_name AS name
        FROM kin_chats c
        JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'agent' AND m.left_at IS NULL
        JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          AND a.role = 'lead' AND a.retired_at IS NOT NULL
        WHERE c.org_id = ${message.orgId} AND c.chat_id = ${message.chatId}
          AND (c.kind = 'direct' OR ${catchingUp})
        ORDER BY a.agent_id LIMIT 1`.pipe(
        Effect.mapError(toPersistenceSqlError("KinChatWake.retiredNotice")),
      );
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
    return [] as KinAgentId[];
  }
  const queuedAgents: Array<KinAgentId> = [];
  const personId = message.author.personId;
  for (const target of targets) {
    const agentId = KinAgentId.make(target.agentId);
    const event = wakeEvent(message, agentId, options.actionId);
    const dedupeKey = event.dedupeKey;
    if (
      catchingUp &&
      (yield* sql`SELECT 1 FROM kin_events
        WHERE org_id = ${event.orgId} AND dedupe_key = ${dedupeKey}`.pipe(
        Effect.mapError(toPersistenceSqlError("KinChatWake.dedupeCheck")),
      )).length > 0
    )
      continue;
    const isOwner = yield* mayActAsOwner(message.orgId, personId, {
      personId: target.ownerPersonId,
    }).pipe(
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
          .pipe(Effect.mapError(toPersistenceSqlError("KinChatWake.admitted")));
    if (queued === "queued") queuedAgents.push(agentId);
  }
  return queuedAgents;
});
