import {
  type KinChatId,
  KinChoiceCardState,
  KinMessageId,
  KinOrgId,
  TrimmedNonEmptyString,
  type KinMessage,
  type KinPersonId,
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
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { InitialPass } from "../host/offlineCatchUp.ts";
import { recordSkips } from "../host/offlineSkips.ts";
import { unlessSealed } from "../replay/sealed.ts";
import { KinPresence } from "../reply/KinPresence.ts";
import { KinTeam } from "../team/KinTeam.ts";
import { KinEventQueue } from "./KinEventQueue.ts";
import { ensurePrivateNoticeChat, noticeExcerpt } from "./privateNoticeChat.ts";
import {
  UNANSWERED_NOTICE_PREFIX,
  admitTeammateTurn,
  enqueueWakeEvent,
  queueForMessage,
  showQueuedLine,
  unansweredNotice,
  wakeEvent,
} from "./queueForMessage.ts";
import { RETIRED_NOTICE_PREFIX } from "./Retirement.ts";
import * as LeadAccess from "./LeadAccess.ts";
import { mayActAsOwner } from "../people/KinAccess.ts";
import { MINUTE_MS } from "../durations.ts";
import { plainFactCardTap } from "../pulse/plainFactCardTap.ts";
import * as LeadDelivery from "./LeadDelivery.ts";
import type { CardTapAnswer } from "./cardTapDeliveries.ts";
import { rememberNoTurn } from "../why/turnWrites.ts";

export { wakeEvent } from "./queueForMessage.ts";

const decodeChoice = Schema.decodeUnknownOption(KinChoiceCardState);
const decodeTap = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ actionId: TrimmedNonEmptyString, handled: Schema.optional(Schema.Boolean) }),
  ),
);
export const CATCH_UP_WINDOW = { hours: 24 } as const;
const noLastAlive = Effect.succeed<ReadonlyMap<KinOrgId, number>>(new Map());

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
        OR (c.default_answerer != 0 AND COALESCE(c.lead_agent_id, l.agent_id) = l.agent_id AND NOT EXISTS (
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
 * Listens for committed human widget taps, Team room asks, and catch-up messages after downtime.
 * Ordinary text posts are queued atomically inside `KinChatService.post` via `queueForMessage`.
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
  const queueServices = Effect.provideContext(
    Context.make(SqlClient.SqlClient, sql).pipe(
      Context.add(KinChatRepository, repo),
      Context.add(KinChatHub, hub),
      Context.add(KinEventQueue, queue),
    ),
  );
  const dailyTurns = yield* LeadAccess.dailyTurns;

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
          (yield* admitTeammateTurn(
            message,
            tap.personId,
            { agentId, name, direct: true },
            event.dedupeKey,
            { dailyTurns, cardTap: true },
          ).pipe(noticeServices)) === null;
        const result = accepted ? yield* enqueueWakeEvent(sql, queue, event) : "refused";
        if (result === "refused") {
          yield* delivery.fallback(item);
          return;
        }
        yield* delivery.track(item);
        return result === "queued" ? agentId : undefined;
      }),
    );
    if (queuedFor !== undefined)
      yield* showQueuedLine(presence, orgId, chatId, queuedFor).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
  });

  const wake = Effect.fn("KinChatWake.wake")(
    function* (
      message: KinMessage,
      options: { readonly catchingUp?: boolean; readonly alreadyQueued?: boolean } = {},
    ) {
      const catchingUp = options.catchingUp ?? false;
      const alreadyQueued = options.alreadyQueued ?? false;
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
      if (alreadyQueued && message.kind === "text") return;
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
      const queuedAgents = yield* queueForMessage(message, {
        dailyTurns,
        actionId: Option.getOrUndefined(actionId),
        catchingUp,
      }).pipe(queueServices);
      for (const agentId of queuedAgents) {
        yield* showQueuedLine(presence, message.orgId, message.chatId, agentId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
      }
    },
    (effect, _message, options) =>
      options?.catchingUp === true
        ? effect
        : effect.pipe(
            Effect.catchCause((cause) => Effect.logError("Kin chat wake-up failed", { cause })),
          ),
  );

  // Messages posted while the server was down or Kin was off never reached the hub.
  // Subscribe before activation so nothing posted from here on is missed.
  const events = yield* hub.subscribeAll;
  const initialPass = yield* InitialPass;
  yield* unlessSealed(
    (initialPass?.lastAlive ?? noLastAlive).pipe(
      Effect.flatMap((lastAlive) =>
        catchUp(lastAlive, (message) =>
          wake(message, { catchingUp: true }).pipe(noticeServices),
        ).pipe(noticeServices),
      ),
      Effect.flatMap((failedOrgs) => initialPass?.chatDone(failedOrgs) ?? Effect.void),
    ),
  ).pipe(
    Effect.andThen(
      Stream.runForEach(events, (event) =>
        event.type === "message.posted"
          ? wake(event.message, { catchingUp: false, alreadyQueued: event.queued === true })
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
        const [source] = yield* sql<{ kind: string; title: string | null }>`
          SELECT kind, title FROM kin_chats
          WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND archived_at IS NULL`;
        const isGroup = source !== undefined && source.kind !== "direct";
        const targetChatId = isGroup
          ? yield* ensurePrivateNoticeChat({
              orgId: message.orgId,
              sourceChatId: message.chatId,
              personId: message.author.personId,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(KinChatRepository, repo),
              Effect.provideService(KinChatHub, hub),
            )
          : message.chatId;
        if (targetChatId === undefined) return;
        const messageId = KinMessageId.make(
          `kin-no-memory-${shortHash(`${targetChatId}:${message.chatId}`, 32)}`,
        );
        if (Option.isSome(yield* repo.getMessage({ orgId: message.orgId, messageId }))) return;
        const notice = yield* repo.insertMessage({
          orgId: message.orgId,
          chatId: targetChatId,
          // Fixed words about this server, said privately for groups.
          audience: "chat",
          messageId,
          author: { _tag: "system" },
          kind: "system",
          body: isGroup
            ? `Your message in ${noticeExcerpt(source.title ?? "") || "your group chat"} went unanswered: ${noMemoryNotice(lead.name)}`
            : noMemoryNotice(lead.name),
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
