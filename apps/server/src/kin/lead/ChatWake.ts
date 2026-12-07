import * as KinBlocks from "../blocks/KinBlocks.ts";
import {
  KinAgentId,
  KinChatId,
  KinEventId,
  KinChoiceCardState,
  KinMessageId,
  KinMemberId,
  KinOrgId,
  TrimmedNonEmptyString,
  type KinEvent,
  type KinMessage,
  type KinPersonId,
  type KinReaction,
} from "@t3tools/contracts";

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { shortHash } from "../shortHash.ts";
import { forkParked } from "../../serverActivation.ts";
import { KinChatHub, type KinChatHubEvent } from "../chat/KinChatHub.ts";
import { keyMessageSourceKey } from "../chat/keySent.ts";
import { codingAgentSource, storedStamp } from "./OutsideContent.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { privateDirectChatSql } from "../scheduled/personal.ts";
import { speakerOrder } from "../floor/KinFloor.ts";
import { InitialPass } from "../host/offlineCatchUp.ts";
import { recordSkips } from "../host/offlineSkips.ts";
import { unlessSealed } from "../replay/sealed.ts";
import { KinPresence, queueLabel, syncQueued } from "../reply/KinPresence.ts";
import { KinTeam } from "../team/KinTeam.ts";
import { KinEventQueue } from "./KinEventQueue.ts";
import { RETIRED_NOTICE_PREFIX, retiredAgentNotice, retiredNoticeId } from "./Retirement.ts";
import { teammatesLimited } from "./KinBudget.ts";
import * as LeadAccess from "./LeadAccess.ts";
import * as Reach from "./Reach.ts";
import { mayActAsOwner } from "../people/KinAccess.ts";
import { HOUR_MS, MINUTE_MS } from "../durations.ts";
import { plainFactCardTap } from "../pulse/plainFactCardTap.ts";
import * as LeadDelivery from "./LeadDelivery.ts";
import type { CardTapAnswer } from "./cardTapDeliveries.ts";
import { rememberNoTurn } from "../why/turnWrites.ts";

const decodeChoice = Schema.decodeUnknownOption(KinChoiceCardState);
const decodeTap = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ actionId: TrimmedNonEmptyString, handled: Schema.optional(Schema.Boolean) }),
  ),
);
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
export const CATCH_UP_WINDOW = { hours: 24 } as const;
const UNANSWERED_NOTICE_PREFIX = "kin-unanswered:";
const noLastAlive = Effect.succeed<ReadonlyMap<KinOrgId, number>>(new Map());
/** Kin's line once a teammate's day of turns is used up, and how often it is said again. */
const LIMIT_ID = "kin-dm-limit-";

type UnansweredReason =
  | { readonly kind: "recovery" | "limit" | "no_memory" }
  | { readonly kind: "restricted" | "retired"; readonly agentName: string };

const LIMIT_NOTICE =
  "Your message wasn't answered because you've reached your daily limit for agent turns.";

const noticeExcerpt = (body: string) => {
  const clean = body.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const chars = Array.from(clean);
  return chars.length > 60 ? `${chars.slice(0, 59).join("").trimEnd()}…` : clean;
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
        return direct ? LIMIT_NOTICE : "You had reached your daily limit for agent turns.";
      case "no_memory":
        return direct
          ? "Your message wasn't answered because this server has no memory repository set up for its agents."
          : "This server has no memory repository set up for its agents.";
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

const noticeChat = Effect.fn("KinChatWake.noticeChat")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly personId: KinPersonId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, chatId, personId } = input;
  const [direct] = yield* sql<{ chatId: KinChatId }>`SELECT candidate.chat_id AS "chatId"
    FROM kin_chat_members recipient JOIN kin_chat_members candidate
      ON candidate.org_id = recipient.org_id AND candidate.chat_id = recipient.chat_id
      AND candidate.principal_kind = 'agent' AND candidate.left_at IS NULL
    WHERE recipient.org_id = ${orgId} AND recipient.person_id = ${personId}
      AND recipient.principal_kind = 'person' AND recipient.left_at IS NULL
      AND ${privateDirectChatSql(sql, sql`candidate.org_id`, sql`candidate.chat_id`, sql`${personId}`, sql`candidate.agent_id`)}
    ORDER BY EXISTS (SELECT 1 FROM kin_chat_members room
      WHERE room.org_id = candidate.org_id AND room.chat_id = ${chatId}
        AND room.agent_id = candidate.agent_id AND room.left_at IS NULL) DESC, candidate.chat_id
    LIMIT 1`;
  if (direct !== undefined) return direct.chatId;
  const [recipient] = yield* sql`SELECT 1 FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  if (recipient === undefined) return undefined;
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const hash = shortHash(`${orgId.length}:${orgId}${personId}`, 32);
  const inboxId = KinChatId.make(`kin-notices-${hash}`);
  const inbox = yield* repo.createChat({
    orgId,
    chatId: inboxId,
    kind: "direct",
    directKey: inboxId,
    title: "Avalon Flow notices",
    teamId: null,
    lastMessageAt: null,
    createdAt: DateTime.formatIso(yield* DateTime.now),
    archivedAt: null,
  });
  if (inbox.chatId !== inboxId) return undefined;
  const members = yield* repo.listMembers(inbox);
  if (members.length > 0) {
    const [member] = members;
    return members.length === 1 &&
      member?.principal._tag === "person" &&
      member.principal.personId === personId &&
      member.leftAt === null
      ? inboxId
      : undefined;
  }
  yield* repo.addMember({
    orgId,
    chatId: inboxId,
    memberId: KinMemberId.make(`kin-notices-member-${hash}`),
    principal: { _tag: "person", personId },
    role: "guest",
    joinedAt: inbox.createdAt,
    leftAt: null,
    mutedUntil: null,
  });
  yield* sql.afterCommit(hub.publish({ type: "chat.created", orgId, chat: inbox }));
  return inboxId;
});

const unansweredNotice = Effect.fn("KinChatWake.unansweredNotice")(function* (
  message: Pick<KinMessage, "orgId" | "chatId" | "messageId"> & { readonly personId: KinPersonId },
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
        body: string;
        messageKind: string;
      }>`
        SELECT c.kind, c.title, substr(m.body, 1, 240) AS body, m.kind AS "messageKind"
        FROM kin_chats c JOIN kin_messages m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        WHERE c.org_id = ${orgId} AND c.chat_id = ${message.chatId} AND c.archived_at IS NULL
          AND m.message_id = ${message.messageId} AND m.author_kind = 'human'
          AND m.author_person_id = ${personId} AND m.status = 'posted'`;
      if (source === undefined) return;
      const chatId = source.kind === "direct" ? message.chatId : yield* noticeChat(message);
      if (chatId === undefined) return;
      const notice = yield* repo.insertMessage({
        orgId: message.orgId,
        chatId,
        audience: "chat",
        messageId: noticeId,
        author: { _tag: "system" },
        kind: "system",
        body: unansweredBody(reason, source),
        intent: null,
        mentions: [],
        replyTo: chatId === message.chatId && reason.kind !== "retired" ? message.messageId : null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: DateTime.formatIso(yield* DateTime.now),
        editedAt: null,
      });
      yield* sql.afterCommit(
        hub.publish({ type: "message.posted", orgId: message.orgId, message: notice }),
      );
    }),
  );
});

const catchUpOrg = Effect.fn("KinChatWake.catchUpOrg")(
  function* <E>(
    orgId: KinOrgId,
    lastAlive: number | undefined,
    visit: (message: KinMessage) => Effect.Effect<void, E>,
    unconfigured: boolean,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* KinChatRepository;
    // Without a heartbeat, only recorded skips prove which posts were missed.
    // A NULL bound leaves older chat history out of the first scan.
    const since =
      lastAlive === undefined
        ? null
        : DateTime.formatIso(DateTime.makeUnsafe(lastAlive - MINUTE_MS));
    // Human posts have neither an agent nor a thread, making their date range seekable.
    const rows = yield* sql<{ messageId: KinMessageId; chatId: KinChatId; personId: KinPersonId }>`
    WITH candidates(message_id) AS MATERIALIZED (
      SELECT message_id FROM kin_messages INDEXED BY idx_kin_messages_agent_thread
      WHERE org_id = ${orgId} AND author_agent_id IS NULL AND author_thread_id IS NULL
        AND created_at >= ${since} AND author_kind = 'human'
      UNION
      SELECT ref FROM kin_offline_skips WHERE org_id = ${orgId} AND kind = 'message'
    )
    SELECT DISTINCT m.message_id AS "messageId", m.chat_id AS "chatId",
      m.author_person_id AS "personId", m.created_at, m.seq
    FROM candidates
    CROSS JOIN kin_messages m ON m.message_id = candidates.message_id AND m.org_id = ${orgId}
    JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.archived_at IS NULL
    JOIN kin_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN kin_leads l ON l.org_id = am.org_id AND l.agent_id = am.agent_id
    JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE m.author_kind = 'human' AND m.author_person_id IS NOT NULL
      AND m.status = 'posted' AND m.kind IN ('text', 'widget_action')
      AND m.origin_json IS NULL AND (NOT ${unconfigured} OR m.kind = 'text')
      -- In a group, only what this lead would answer: it is named, or nobody is and it leads.
      AND (a.retired_at IS NULL OR c.kind = 'direct' OR NOT EXISTS (
        SELECT 1 FROM kin_chat_members live
        JOIN kin_agents target ON target.org_id = live.org_id AND target.agent_id = live.agent_id
          AND target.role = 'lead' AND target.retired_at IS NULL
        WHERE live.org_id = c.org_id AND live.chat_id = c.chat_id AND live.left_at IS NULL))
      AND (c.kind = 'direct'
        OR EXISTS (SELECT 1 FROM json_each(m.mentions_json) j WHERE j.value = am.member_id)
        OR (COALESCE(c.lead_agent_id, l.agent_id) = l.agent_id AND NOT EXISTS (
          SELECT 1 FROM json_each(m.mentions_json) j
          JOIN kin_chat_members x ON x.org_id = m.org_id AND x.chat_id = m.chat_id
            AND x.member_id = j.value AND x.principal_kind = 'agent' AND x.left_at IS NULL)))
      AND NOT EXISTS (SELECT 1 FROM kin_offline_skips skip
        WHERE skip.org_id = m.org_id AND skip.kind = 'message' AND skip.ref = m.message_id
          AND skip.reason = 'catch_up_failed')
      AND NOT EXISTS (SELECT 1 FROM kin_messages n WHERE n.org_id = m.org_id
        AND n.message_id IN (${RETIRED_NOTICE_PREFIX} || m.message_id, ${UNANSWERED_NOTICE_PREFIX} || m.message_id))
      AND NOT EXISTS (SELECT 1 FROM kin_events e
        WHERE e.org_id = m.org_id AND e.dedupe_key =
          CASE m.kind WHEN 'text' THEN 'chat-message:' ELSE 'widget-action:' END
            || m.message_id || ':' || l.agent_id
        AND ((NOT ${unconfigured} AND a.retired_at IS NULL)
            OR e.replied_at IS NOT NULL OR e.state = 'done'
            OR (e.state = 'expired' AND json_extract(e.json, '$._admissionRefusal') IS NOT NULL)))
      -- Only an inherited group route is suppressed by another lead's event, even if it failed.
      AND (c.kind = 'direct'
        OR EXISTS (SELECT 1 FROM json_each(m.mentions_json) j WHERE j.value = am.member_id)
        OR NOT EXISTS (SELECT 1 FROM kin_events e
          WHERE e.org_id = m.org_id AND e.agent_id <> l.agent_id
            AND e.dedupe_key >= CASE m.kind WHEN 'text' THEN 'chat-message:' ELSE 'widget-action:' END
              || m.message_id || ':'
            AND e.dedupe_key < CASE m.kind WHEN 'text' THEN 'chat-message:' ELSE 'widget-action:' END
              || m.message_id || ';'))
      AND NOT EXISTS (SELECT 1 FROM kin_messages x
        WHERE x.org_id = m.org_id AND x.chat_id = m.chat_id AND x.seq > m.seq
          AND x.author_kind = 'agent' AND x.author_agent_id = l.agent_id
          AND x.status = 'posted' AND x.relay_json IS NULL
          AND (x.reply_to = m.message_id OR (x.reply_to IS NULL AND NOT EXISTS (
            SELECT 1 FROM kin_offline_skips skipped
            WHERE skipped.org_id = m.org_id AND skipped.kind = 'message' AND skipped.ref = m.message_id))))
    ORDER BY m.created_at, m.seq, m.message_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinChatWake.catchUpOrg")),
    );
    for (const { messageId, chatId, personId } of rows) {
      yield* Effect.gen(function* () {
        const message = yield* repo.getMessage({ orgId, messageId });
        if (Option.isSome(message)) yield* visit(message.value);
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterrupts(cause),
          (cause) =>
            Effect.gen(function* () {
              yield* Effect.logError("Kin could not catch up a chat message", {
                orgId,
                messageId,
                cause,
              });
              yield* unansweredNotice(
                { orgId, chatId, personId, messageId },
                KinMessageId.make(UNANSWERED_NOTICE_PREFIX + messageId),
                { kind: "recovery" },
              ).pipe(
                Effect.catchCause((noticeCause) =>
                  Effect.logWarning("Kin could not post an unanswered-message notice", {
                    orgId,
                    messageId,
                    cause: noticeCause,
                  }),
                ),
              );
              yield* recordSkips(orgId, "message", [
                { ref: messageId, reason: "catch_up_failed", at: yield* Clock.currentTimeMillis },
              ]).pipe(
                Effect.catchCause((skipCause) =>
                  Effect.logWarning("Kin could not record a failed chat catch-up", {
                    orgId,
                    messageId,
                    cause: skipCause,
                  }),
                ),
              );
            }),
        ),
      );
    }
  },
  (effect, orgId) =>
    effect.pipe(
      Effect.as(true),
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) =>
          Effect.logError("Kin chat wake-up catch-up failed", { orgId, cause }).pipe(
            Effect.as(false),
          ),
      ),
    ),
);
const catchUp = Effect.fn("KinChatWake.catchUp")(
  function* <E>(
    lastAlive: ReadonlyMap<KinOrgId, number> | null,
    visit: (message: KinMessage) => Effect.Effect<void, E>,
    unconfigured = false,
  ) {
    if (lastAlive === null) return null;
    const sql = yield* SqlClient.SqlClient;
    const orgs = yield* sql<{ orgId: string }>`
      SELECT DISTINCT org_id AS "orgId" FROM kin_leads ORDER BY org_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinChatWake.catchUp")),
    );
    const failedOrgs: Array<KinOrgId> = [];
    for (const org of orgs) {
      const orgId = KinOrgId.make(org.orgId);
      if (!(yield* catchUpOrg(orgId, lastAlive.get(orgId), visit, unconfigured)))
        failedOrgs.push(orgId);
    }
    return failedOrgs;
  },
  Effect.catchCauseIf(
    (cause) => !Cause.hasInterrupts(cause),
    (cause) => Effect.logError("Kin chat wake-up catch-up failed", { cause }).pipe(Effect.as(null)),
  ),
);

/**
 * Turns committed human chat posts and widget taps into `chat.message` and `widget.action`
 * events for the leads the floor grants a reply: the leads a message mentions, else the chat's
 * lead. Only a person's message wakes anyone, so two leads never set each other off, and each
 * message wakes a lead at most once (its event id is the message and the lead).
 */
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const hub = yield* KinChatHub;
  const repo = yield* KinChatRepository;
  const queue = yield* KinEventQueue;
  const deliveries = yield* Effect.serviceOption(LeadDelivery.KinLeadDelivery);
  const presence = yield* Effect.serviceOption(KinPresence);
  const team = yield* Effect.serviceOption(KinTeam);
  const noticeServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(KinChatRepository, repo),
      Context.add(KinChatHub, hub),
    ),
  );
  const dailyTurns = yield* LeadAccess.dailyTurns;
  // The working line shows the moment a message is accepted, before any wake-up claims it.
  const showQueued = Effect.fn("KinChatWake.showQueued")(
    function* (orgId: KinOrgId, chatId: KinChatId, agentId: KinAgentId) {
      if (Option.isNone(presence)) return;
      const label = yield* queueLabel(orgId, agentId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      yield* presence.value.queued(orgId, chatId, agentId, label, yield* Clock.currentTimeMillis);
    },
    Effect.catchCause((cause) => Effect.logWarning("Kin queue line failed", { cause })),
  );

  const catchUpRefusal = (message: KinMessage, personId: KinPersonId, reason: UnansweredReason) =>
    unansweredNotice(
      { ...message, personId },
      KinMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId),
      reason,
    ).pipe(noticeServices);

  /**
   * A teammate wakes a lead (never across a restricted pair, `Reach`) for at most `dailyTurns`
   * turns in any 24 hours across every chat: the owner pays for each. Past that the chat says so
   * once. Run in the transaction that enqueues, so the count and the turn are one step.
   */
  const admitted = Effect.fn("KinChatWake.admitted")(function* (
    message: KinMessage,
    personId: KinPersonId,
    target: { readonly agentId: KinAgentId; readonly name: string; readonly direct: boolean },
    dedupeKey: string,
    cardTap = false,
    catchingUp = false,
  ) {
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
      !(yield* Reach.reaches(
        message.orgId,
        Reach.person(personId),
        Reach.agent(target.agentId),
      ).pipe(access))
    ) {
      yield* rememberNoTurn(message, "reach_restricted").pipe(access);
      yield* blocked("wake.reach");
      if (catchingUp)
        yield* catchUpRefusal(message, personId, { kind: "restricted", agentName: target.name });
      return "not_allowed";
    }
    const used = yield* LeadAccess.recentTurns({
      ...pair,
      now: yield* Clock.currentTimeMillis,
    }).pipe(access);
    if (used.turns < dailyTurns || !(yield* teammatesLimited(message.orgId).pipe(access)))
      return null;
    yield* rememberNoTurn(message, "person_turn_limit").pipe(access);
    if (cardTap) {
      yield* blocked("cap.teammate_turns", "silent");
      return "limit";
    }
    if (catchingUp) {
      yield* catchUpRefusal(message, personId, { kind: "limit" });
      yield* blocked("cap.teammate_turns", target.direct ? "notice_direct" : "notice_group");
      return LIMIT_NOTICE;
    }
    // Everyone in a group reads the line, so there it names who it is about.
    const [person] = target.direct
      ? []
      : yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
          WHERE org_id = ${message.orgId} AND person_id = ${personId}`;
    const body =
      person === undefined
        ? `${target.name} has answered as much as it can for you today and didn't see your last message. Send it again later.`
        : `${target.name} has answered as much as it can for ${person.name} today and didn't see their last message. ${person.name} can send it again later.`;
    // Said again at most once an hour while the day's turns stay used up: never silence.
    const now = yield* Clock.currentTimeMillis;
    const [said] = yield* sql<{ at: string }>`SELECT created_at AS at FROM kin_messages
      WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND author_kind = 'system'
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
      chatId: message.chatId,
      // Fixed words, about the asker, said where they asked.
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
    yield* blocked("cap.teammate_turns", person === undefined ? "notice_direct" : "notice_group");
    yield* sql.afterCommit(
      hub.publish({ type: "message.posted", orgId: message.orgId, message: notice }),
    );
    return body;
  });

  const retiredNotice = Effect.fn("KinChatWake.retiredNotice")(function* (
    message: KinMessage,
    catchingUp: boolean,
  ) {
    if (message.author._tag !== "human") return;
    const [agent] = yield* sql<{ name: string }>`SELECT a.display_name AS name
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
    if (agent === undefined) return;
    yield* rememberNoTurn(message, "agent_retired").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const messageId = retiredNoticeId(message.messageId);
    yield* unansweredNotice({ ...message, personId: message.author.personId }, messageId, {
      kind: "retired",
      agentName: agent.name,
    }).pipe(noticeServices);
  });

  const enqueue = (event: KinEvent) =>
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
        KinEventQueueConflict: (error) =>
          Effect.logWarning("Kin chat wake-up conflicts with a stored event", error).pipe(
            Effect.as("refused" as const),
          ),
      }),
    );

  const wakeFactCard = Effect.fn("KinChatWake.wakeFactCard")(function* (
    message: KinMessage,
    delivery: LeadDelivery.KinLeadDelivery["Service"],
    tap: NonNullable<Effect.Success<ReturnType<typeof plainFactCardTap>>>,
    actionId: string,
  ) {
    const { orgId, chatId } = message;
    const queuedFor = yield* sql.withTransaction(
      Effect.gen(function* () {
        const widget = Option.getOrUndefined(
          yield* repo.getWidget({ orgId, widgetId: tap.widgetId }),
        );
        if (
          widget === undefined ||
          widget.type !== "choice" ||
          widget.chatId !== chatId ||
          widget.closedAt === null ||
          tap.revision === undefined ||
          widget.revision !== tap.revision + 1 ||
          widget.messageId !== message.replyTo
        )
          return;
        const card = Option.getOrUndefined(decodeChoice(widget.state));
        const option = card?.options.find((option) => option.optionId === tap.optionId);
        if (
          option === undefined ||
          card?.answer?.via !== "tap" ||
          card.answer.personId !== tap.personId ||
          card.answer.optionId !== tap.optionId
        )
          return;
        const asked = yield* repo.getMessage({ orgId, messageId: widget.messageId });
        if (Option.isNone(asked) || asked.value.author._tag !== "agent") return;
        const { agentId } = asked.value.author;
        const agent = yield* repo.getAgent({ orgId, agentId });
        if (Option.isNone(agent)) return;
        const { displayName: name, ownerPersonId } = agent.value;
        const event = wakeEvent(message, agentId, actionId);
        const item = {
          kind: "card_tap",
          orgId,
          eventId: event.eventId,
          agentId,
          chatId,
          widget: {
            widgetId: widget.widgetId,
            type: widget.type,
            state: {
              personId: tap.personId,
              optionId: tap.optionId,
              revision: widget.revision,
              label: option.label,
              agentName: name,
            } satisfies typeof CardTapAnswer.Type,
          },
          fallbackBody: "",
          deadlineAt: DateTime.toEpochMillis(event.receivedAt) + LeadDelivery.CARD_TAP_DEADLINE_MS,
        } satisfies LeadDelivery.Delivery;
        const owner = yield* mayActAsOwner(orgId, tap.personId, { personId: ownerPersonId }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orElseSucceed(() => false),
        );
        const accepted =
          owner ||
          (yield* admitted(
            message,
            tap.personId,
            { agentId, name, direct: true },
            event.dedupeKey,
            true,
          )) === null;
        const result = accepted ? yield* enqueue(event) : "refused";
        if (result === "refused") {
          yield* delivery.fallback(item);
          return;
        }
        yield* delivery.track(item);
        return result === "queued" ? agentId : undefined;
      }),
    );
    if (queuedFor !== undefined) yield* showQueued(orgId, chatId, queuedFor);
  });

  const wake = Effect.fn("KinChatWake.wake")(
    function* (message: KinMessage, catchingUp = false) {
      if (message.author._tag !== "human" || message.status !== "posted") return;
      if (message.kind !== "text" && message.kind !== "widget_action") return;
      // Kin's copy of a person's words (`kin_hand_off`) is woken once by the hand-off itself.
      if (message.origin !== undefined) return;
      // Agents it names in the Team room talk it over: the discussion's turns answer it.
      if (
        Option.isSome(team) &&
        (yield* team.value.personAsked(message).pipe(Effect.orElseSucceed(() => false)))
      )
        return;
      const tap =
        message.kind === "widget_action"
          ? yield* decodeTap(message.body).pipe(Effect.option)
          : Option.none();
      // A tap the server finished alone, such as Snooze or Pause, is not the lead's to answer.
      if (Option.isSome(tap) && tap.value.handled === true) return;
      if (Option.isSome(tap) && message.widgetId !== null) {
        const widget = yield* repo.getWidget({
          orgId: message.orgId,
          widgetId: message.widgetId,
        });
        if (
          Option.isSome(widget) &&
          typeof widget.value.state === "object" &&
          widget.value.state !== null &&
          "askId" in widget.value.state
        )
          return;
      }
      const actionId = tap.pipe(Option.map((value) => value.actionId));
      if (message.kind === "widget_action" && Option.isNone(actionId))
        return yield* Effect.logWarning("Kin widget action has no readable action id", {
          orgId: message.orgId,
          messageId: message.messageId,
        });
      if (Option.isSome(deliveries) && Option.isSome(actionId)) {
        const factTap = yield* plainFactCardTap(message.orgId, message);
        if (factTap !== undefined)
          return yield* wakeFactCard(message, deliveries.value, factTap, actionId.value);
      }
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
      const targets = mentioned.length > 0 ? mentioned : leads.slice(0, 1);
      if (targets.length === 0) return yield* retiredNotice(message, catchingUp);
      for (const target of targets) {
        const agentId = KinAgentId.make(target.agentId);
        const event = wakeEvent(message, agentId, Option.getOrUndefined(actionId));
        const dedupeKey = event.dedupeKey;
        if (
          catchingUp &&
          (yield* sql`SELECT 1 FROM kin_events
          WHERE org_id = ${event.orgId} AND dedupe_key = ${dedupeKey}`).length > 0
        )
          continue;
        // The owner and co-owners are never capped. Anyone else's turn is counted and enqueued in one step.
        const personId = message.author.personId;
        const queued = (yield* mayActAsOwner(message.orgId, personId, {
          personId: target.ownerPersonId,
        }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orElseSucceed(() => false),
        ))
          ? yield* enqueue(event)
          : yield* sql
              .withTransaction(
                admitted(
                  message,
                  personId,
                  { agentId, name: target.name, direct: target.kind === "direct" },
                  dedupeKey,
                  false,
                  catchingUp,
                ).pipe(
                  Effect.flatMap((refusal) => {
                    if (refusal === null) return enqueue(event);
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
        if (queued === "queued") yield* showQueued(message.orgId, message.chatId, agentId);
      }
    },
    (effect, _message, catchingUp) =>
      catchingUp
        ? effect
        : effect.pipe(
            Effect.catchCause((cause) => Effect.logError("Kin chat wake-up failed", { cause })),
          ),
  );

  // A waking reaction (the chat service decides) becomes `chat.reaction`; withdrawing it before
  // a wake-up claims it cancels the event and its working line. Withdrawing a yes the lead already
  // took up wakes it with `withdrawn`. Other reactions are feedback only.
  const react = Effect.fn("KinChatWake.react")(
    function* (event: Extract<KinChatHubEvent, { type: "reaction.updated" }>) {
      const { reaction, sameAnswerReplacement } = event;
      const keyFor = ({ emoji, createdAt }: Pick<KinReaction, "emoji" | "createdAt">) =>
        `chat-reaction:${reaction.messageId}:${reaction.memberId}:${emoji}:${createdAt}`;
      const dedupeKey = keyFor(reaction);
      if (reaction.removedAt !== null) {
        const queuedReaction = sql`org_id = ${reaction.orgId} AND tag = 'chat.reaction'
          AND state = 'queued' AND agent_id = (SELECT author_agent_id FROM kin_messages
            WHERE org_id = ${reaction.orgId} AND chat_id = ${reaction.chatId}
              AND message_id = ${reaction.messageId})
          AND COALESCE(json_extract(json, '$._reactionKey'), dedupe_key) = ${dedupeKey}`;
        if (sameAnswerReplacement !== undefined) {
          // Move only the cancellation key; the queued answer and its event identity stay put.
          yield* sql`UPDATE kin_events
            SET json = json_set(json, '$._reactionKey', ${keyFor(sameAnswerReplacement)})
            WHERE ${queuedReaction}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinChatWake.replaceReaction")),
          );
          return;
        }
        const expired = yield* sql<{ agentId: string }>`UPDATE kin_events SET state = 'expired'
          WHERE ${queuedReaction} RETURNING agent_id AS "agentId"`.pipe(
          Effect.mapError(toPersistenceSqlError("KinChatWake.unreact")),
        );
        if (Option.isSome(presence))
          for (const row of expired)
            yield* syncQueued(presence.value, reaction.orgId, KinAgentId.make(row.agentId)).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
        if (expired.length > 0) return;
      }
      if (!event.woke) return;
      const withdrawn = reaction.removedAt !== null;
      const key = withdrawn
        ? `chat-reaction-withdrawn:${reaction.messageId}:${reaction.memberId}:${reaction.emoji}:${reaction.removedAt}`
        : dedupeKey;
      const message = yield* repo.getMessage({
        orgId: reaction.orgId,
        messageId: reaction.messageId,
      });
      if (Option.isNone(message) || message.value.author._tag !== "agent") return;
      const agentId = message.value.author.agentId;
      const queued = yield* queue
        .enqueue({
          _tag: "chat.reaction",
          orgId: reaction.orgId,
          eventId: KinEventId.make(`chat-reaction-${shortHash(key, 32)}`),
          agentId,
          receivedAt: DateTime.makeUnsafe(reaction.removedAt ?? reaction.createdAt),
          dedupeKey: key,
          provenance: event.by,
          chatId: reaction.chatId,
          messageId: reaction.messageId,
          emoji: reaction.emoji,
          ...(event.changedFrom === undefined ? {} : { changedFrom: event.changedFrom }),
          ...(withdrawn ? { withdrawn: true } : {}),
        })
        .pipe(
          Effect.map((result) => !result.duplicate),
          Effect.catchTags({
            KinEventQueueRetiredAgent: () => Effect.succeed(false),
            KinEventQueueUnknownAgent: () => Effect.succeed(false),
            KinEventQueueConflict: (error) =>
              Effect.logWarning("Kin reaction wake-up conflicts with a stored event", error).pipe(
                Effect.as(false),
              ),
          }),
        );
      if (queued) yield* showQueued(reaction.orgId, reaction.chatId, agentId);
    },
    Effect.catchCause((cause) => Effect.logError("Kin reaction wake-up failed", { cause })),
  );

  // Messages posted while the server was down or Kin was off never reached the hub.
  // Subscribe before activation so nothing posted from here on is missed.
  const events = yield* hub.subscribeAll;
  const initialPass = yield* InitialPass;
  yield* unlessSealed(
    (initialPass?.lastAlive ?? noLastAlive).pipe(
      Effect.flatMap((lastAlive) =>
        catchUp(lastAlive, (message) => wake(message, true).pipe(noticeServices)).pipe(
          noticeServices,
        ),
      ),
      Effect.flatMap((failedOrgs) => initialPass?.chatDone(failedOrgs) ?? Effect.void),
    ),
  ).pipe(
    Effect.andThen(
      Stream.runForEach(events, (event) =>
        event.type === "message.posted"
          ? wake(event.message, false)
          : event.type === "reaction.updated"
            ? react(event)
            : Effect.void,
      ),
    ),
    forkParked,
  );
});

export const layer = Layer.effectDiscard(make);

/** What a person reads when this host's agents can't run for want of a memory repository. */
const noMemoryNotice = (lead: string) =>
  `${lead} can't answer: this server has no memory repository set up for its agents, so none of them can start. Whoever runs the server can set KIN_MEMORY_REPOSITORIES.`;

/**
 * With no memory repository the runner never starts, so a person's message would meet silence.
 * Instead each chat with an agent hears why, once.
 */
export const unconfiguredLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const hub = yield* KinChatHub;
    const repo = yield* KinChatRepository;
    const explain = Effect.fn("KinChatWake.noMemory")(
      function* (message: KinMessage, catchingUp = false) {
        if (message.author._tag !== "human" || message.status !== "posted") return;
        const [lead] = yield* sql<{ name: string }>`SELECT a.display_name AS name
          FROM kin_chat_members m
          JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
            AND a.role = 'lead' AND a.retired_at IS NULL
          WHERE m.org_id = ${message.orgId} AND m.chat_id = ${message.chatId}
            AND m.principal_kind = 'agent' AND m.left_at IS NULL
          ORDER BY a.created_at, a.agent_id LIMIT 1`;
        if (lead === undefined) return;
        yield* rememberNoTurn(message, "memory").pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const pendingNoticeId = KinMessageId.make(UNANSWERED_NOTICE_PREFIX + message.messageId);
        if (catchingUp)
          return yield* unansweredNotice(
            { ...message, personId: message.author.personId },
            pendingNoticeId,
            { kind: "no_memory" },
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(KinChatRepository, repo),
            Effect.provideService(KinChatHub, hub),
          );
        if (
          Option.isSome(
            yield* repo.getMessage({ orgId: message.orgId, messageId: pendingNoticeId }),
          )
        )
          return;
        const messageId = KinMessageId.make(`kin-no-memory-${shortHash(message.chatId, 32)}`);
        if (Option.isSome(yield* repo.getMessage({ orgId: message.orgId, messageId }))) return;
        const notice = yield* repo.insertMessage({
          orgId: message.orgId,
          chatId: message.chatId,
          // Fixed words about this server, said where someone asked.
          audience: "chat",
          messageId,
          author: { _tag: "system" },
          kind: "system",
          body: noMemoryNotice(lead.name),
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
        yield* hub.publish({ type: "message.posted", orgId: message.orgId, message: notice });
        yield* Effect.logWarning("Kin agent can't answer: no memory repository is set", {
          orgId: message.orgId,
          chatId: message.chatId,
        });
      },
      (effect, _message, catchingUp) =>
        catchingUp
          ? effect
          : effect.pipe(
              Effect.catchCause((cause) =>
                Effect.logError("Kin no-memory notice failed", { cause }),
              ),
            ),
    );
    const events = yield* hub.subscribeAll;
    const initialPass = yield* InitialPass;
    yield* unlessSealed(
      (initialPass?.lastAlive ?? noLastAlive).pipe(
        Effect.flatMap((lastAlive) =>
          catchUp(lastAlive, (message) => explain(message, true), true),
        ),
        Effect.flatMap((failedOrgs) => initialPass?.chatDone(failedOrgs) ?? Effect.void),
      ),
    ).pipe(
      Effect.andThen(
        Stream.runForEach(events, (event) =>
          event.type === "message.posted" ? explain(event.message, false) : Effect.void,
        ),
      ),
      forkParked,
    );
  }),
);
