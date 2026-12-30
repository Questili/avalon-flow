import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonMessage,
  type AvalonStillRunning,
  type AvalonOrgId,
  type AvalonChatStopAllInput,
  type AvalonChatStopAllResult,
  type AvalonLeadInterruptInput,
  type AvalonLeadInterruptResult,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonOrgState,
  type AvalonOrgPauseInput,
  type AvalonOrgResumeInput,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId, CommandId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { PersistenceSqlError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import {
  isAdoptedRunMessage,
  wakeupMessageId,
  type PersonIdentity,
} from "../chat/AvalonIdentity.ts";
import * as Chat from "../chat/AvalonChatRepository.ts";
import { actorCanSeeChat } from "../chat/memberAccess.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import type * as Routines from "../triggers/routines.ts";
import { holds } from "../people/handoverRows.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { checkLeadNoticeNow } from "../hostBackup.ts";
import { laneFor, stopStarter } from "../reply/replyLane.ts";
import { avalonStopRule } from "./groupStop.ts";
import * as Queue from "./AvalonEventQueue.ts";
import { isOrgOwner, isOrgPaused, STOP_REASON } from "./orgState.ts";
import { unansweredNotice } from "./queueForMessage.ts";
import { iso } from "../dayText.ts";

/** A claim that races a pause returns its events for this long, so a paused org does not spin. */
export const PAUSE_POLL_INTERVAL_MS = 5_000;
/** Resume expires old automation, not work a person started. */
const PAUSE_EXPIRY_MS = 24 * 60 * 60 * 1_000;
const OLD_PAUSED_NOTICE = "Avalon Flow is paused. Nothing runs until you resume.";
export const PAUSED_NOTICE =
  "All agents are stopped. Something already being sent may still go out.";
/** The pause line while work recovered after a restart couldn't be stopped. */
export const STOP_INCOMPLETE_NOTICE =
  "Avalon Flow is paused, but some work that was running when it restarted could not be stopped. Resume and stop Avalon Flow again to stop it.";
const resumedNotice = (expired: number) =>
  expired === 0
    ? "Avalon Flow resumed."
    : `Avalon Flow resumed. ${expired} queued ${expired === 1 ? "event" : "events"} expired.`;
const EXPIRED_IN_NOTICE = 10;
const CATCH_UP_FIRST_RETRY = 1_000;
const CATCH_UP_RETRY = Schedule.min([Schedule.exponential(1_000), Schedule.spaced(30_000)]);
const noticeName = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");

export class AvalonStopFanOutError extends Schema.TaggedError<AvalonStopFanOutError>()(
  "AvalonStopFanOutError",
  {
    orgId: Schema.String,
    cause: Schema.Defect(),
    /** On a pause: what is known to still run, for the owner's error. */
    stillRunning: Schema.optional(
      Schema.Struct({ agents: Schema.Array(AvalonAgentId), other: Schema.Boolean }),
    ),
  },
) {}
/** Interrupts work in the lead runtime, which owns the thread services the WS side cannot reach. */
export type AvalonStopFanOut = {
  readonly pause: (
    orgId: AvalonOrgId,
    pausedAt: number,
  ) => Effect.Effect<void, AvalonStopFanOutError>;
  readonly resume: (orgId: AvalonOrgId) => Effect.Effect<void>;
  readonly interrupt?: (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
    personId: AvalonPersonId,
    quietCard?: boolean,
  ) => Effect.Effect<"requested" | "held" | false, AvalonStopFanOutError>;
  /** Stops a wake-up aborted for its audience, dropping its draft; its runner requeues its events. */
  readonly abort?: (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) => Effect.Effect<void>;
  /** Notifies an already-acted running wake-up that its source human message was edited or deleted. */
  readonly steerMessageChange?: (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
    input: {
      readonly chatId: AvalonChatId;
      readonly messageId: AvalonMessageId;
      readonly kind: "edited" | "deleted";
    },
  ) => Effect.Effect<void>;
};
type StopError = AvalonChatError | PersistenceSqlError;
const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow organization not found.",
});
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "Only owners and teammates who manage company settings can stop or resume Avalon Flow.",
});
const notTheirTurn = new AvalonChatError({
  reason: "not_allowed",
  message: "You can't do that here.",
});
const invalid = new AvalonChatError({
  reason: "invalid_state",
  message: "Invalid Avalon Flow stop data.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is paused, but some running work could not be stopped. Try again.",
});
const isChatError = Schema.is(AvalonChatError);
const isPersistenceError = Schema.is(PersistenceSqlError);
const mapError = (cause: unknown): StopError =>
  SqlError.isSqlError(cause)
    ? toPersistenceSqlError("AvalonStop")(cause)
    : isChatError(cause) || isPersistenceError(cause)
      ? cause
      : invalid;
const decodeState = Schema.decodeUnknownEffect(AvalonOrgState);

export class AvalonStop extends Context.Service<
  AvalonStop,
  {
    readonly isPaused: (orgId: AvalonOrgId) => Effect.Effect<boolean, PersistenceSqlError>;
    readonly view: (
      people: ReadonlyArray<PersonIdentity>,
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonOrgState, StopError>;
    /** Repeating a pause keeps the first pause and retries the fan-out. */
    readonly pause: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonOrgPauseInput,
    ) => Effect.Effect<AvalonOrgState, StopError>;
    /** Resuming an org that is not paused changes nothing. */
    readonly resume: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonOrgResumeInput,
    ) => Effect.Effect<AvalonOrgState, StopError>;
    readonly attach: (fanOut: AvalonStopFanOut) => Effect.Effect<void, never, Scope.Scope>;
    /** A run ended on `threadId`: a paused company it belongs to reads what still runs again. */
    readonly runEnded: (threadId: ThreadId) => Effect.Effect<void>;
    /** Every paused company reads what still runs again, as after events it may have missed. */
    readonly recheck: () => Effect.Effect<void>;
    /**
     * After the commit that marked them (`abortChatTurns`): stops each wake-up's run without
     * showing anything. Its events wait for a fresh wake-up; no person's authority is involved.
     */
    readonly abortTurns: (
      orgId: AvalonOrgId,
      wakeupIds: ReadonlyArray<AvalonWakeupId>,
    ) => Effect.Effect<void>;
    /** Notifies running wake-ups that already acted that their source message was edited or deleted. */
    readonly steerMessageChange: (
      orgId: AvalonOrgId,
      wakeupIds: ReadonlyArray<AvalonWakeupId>,
      input: {
        readonly chatId: AvalonChatId;
        readonly messageId: AvalonMessageId;
        readonly kind: "edited" | "deleted";
      },
    ) => Effect.Effect<void>;
    /** Only after a committed, authorized Stop tap on a sealed quiet-run card. */
    readonly stopAsked: (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
      personId: AvalonPersonId,
    ) => Effect.Effect<void>;
    readonly settleStopped: (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) => Effect.Effect<void>;
    /** Stop one wake-up. Its events are not retried. */
    readonly interrupt: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonLeadInterruptInput,
    ) => Effect.Effect<AvalonLeadInterruptResult, StopError>;
    /** Stop every running wake-up and cancel queued events for a chat (or one message). */
    readonly stopAll: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonChatStopAllInput,
    ) => Effect.Effect<AvalonChatStopAllResult, StopError>;
  }
>()("t3/avalon/lead/AvalonStop") {}

const acceptedStop = (sql: SqlClient.SqlClient) =>
  sql`EXISTS (SELECT 1 FROM orchestration_command_receipts c
    WHERE c.command_id = json_extract(e.json, '$._stopRequest.commandId')
      AND c.aggregate_kind = 'thread' AND c.aggregate_id = w.thread_id AND c.status = 'accepted')`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scope = yield* Effect.scope;
  const presence = yield* Effect.serviceOption(AvalonPresence);
  const queue = yield* Queue.AvalonEventQueue;
  const chat = yield* Chat.AvalonChatRepository;
  const hub = yield* Hub.AvalonChatHub;
  let attached: AvalonStopFanOut | undefined;
  // Orgs with a run's re-read waiting on their lock, by that read's token; one waiting read covers
  // a burst of run ends.
  const settling = new Map<AvalonOrgId, object>();
  const refresh = yield* AvalonRefreshObserver;
  const settleExpired = (orgId: AvalonOrgId, ids: ReadonlyArray<string>) =>
    Queue.settleEndedEvents(
      { repo: Option.some(chat), hub: Option.some(hub) },
      orgId,
      ids,
      "paused",
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
    );
  // Pause plus its fan-out and resume plus resumeAll run one at a time per org, so the last
  // routine write always matches the stop switch.
  const locks = new Map<AvalonOrgId, Semaphore.Semaphore>();
  const withOrgLock = <A, E, R>(orgId: AvalonOrgId, effect: Effect.Effect<A, E, R>) => {
    let lock = locks.get(orgId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(orgId, lock);
    }
    return lock.withPermits(1)(effect);
  };

  const state = Effect.fn("AvalonStop.state")(function* (orgId: AvalonOrgId) {
    const [row] = yield* sql<{
      paused: number;
      pausedAt: number | null;
      pausedBy: string | null;
      reason: string | null;
    }>`SELECT paused, paused_at AS "pausedAt", paused_by AS "pausedBy", reason
      FROM avalon_org_state WHERE org_id = ${orgId} ORDER BY org_id`;
    return yield* decodeState(
      row === undefined || row.paused === 0 || row.pausedAt === null
        ? { orgId, paused: false, pausedAt: null, pausedBy: null, reason: null }
        : {
            orgId,
            paused: true,
            pausedAt: iso(row.pausedAt),
            pausedBy: row.pausedBy,
            reason: row.reason,
          },
    );
  });
  const member = Effect.fn("AvalonStop.member")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (person === undefined) return yield* notFound;
    const rows =
      yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${person.personId} ORDER BY person_id`;
    if (rows.length === 0) return yield* notFound;
    return person;
  });
  const requireCompany = Effect.fn("AvalonStop.requireCompany")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = yield* member(people, orgId);
    const allowed = yield* holds(orgId, person.personId, "company").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (!allowed) return yield* notAllowed;
    return person;
  });
  /** The pause line in each live agent's owner chat that doesn't have this pause's yet. */
  const notice = Effect.fn("AvalonStop.notice")(function* (
    orgId: AvalonOrgId,
    pausedAt: number,
    body: string = PAUSED_NOTICE,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const chats = yield* sql<{
      chatId: string;
    }>`SELECT DISTINCT l.owner_chat_id AS "chatId" FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} AND NOT EXISTS (SELECT 1 FROM avalon_messages m
        WHERE m.org_id = l.org_id AND m.message_id = ${`${STORED_ID.pause}${pausedAt}:`} || l.owner_chat_id)
      ORDER BY l.owner_chat_id`;
    return yield* Effect.forEach(chats, (row) =>
      Effect.gen(function* () {
        const chatId = AvalonChatId.make(row.chatId);
        return yield* chat.insertMessage({
          orgId,
          chatId,
          audience: "chat",
          messageId: AvalonMessageId.make(`${STORED_ID.pause}${pausedAt}:${row.chatId}`),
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
          createdAt: iso(now),
          editedAt: null,
        });
      }),
    );
  });

  const expiredNames = Effect.fn("AvalonStop.expiredNames")(function* (
    orgId: AvalonOrgId,
    ids: ReadonlyArray<string>,
  ) {
    if (ids.length === 0) return [];
    const names = yield* sql<{ chat: string; from: string }>`SELECT
        COALESCE(c.title, CASE c.kind WHEN 'direct' THEN l.name ELSE 'Group' END, 'Avalon Flow') AS chat,
        COALESCE(p.display_name, a.display_name, 'Avalon Flow') AS "from"
      FROM avalon_events e
      LEFT JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
      LEFT JOIN avalon_chats c ON c.org_id = e.org_id AND c.chat_id = COALESCE(
        json_extract(e.json, '$.origin.chatId'), json_extract(e.json, '$.chatId'), l.owner_chat_id)
      LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND m.chat_id = c.chat_id
        AND m.message_id = json_extract(e.json, '$.messageId')
      LEFT JOIN avalon_people p ON p.org_id = e.org_id AND p.person_id = COALESCE(
        m.author_person_id, json_extract(e.json, '$.origin.personId'),
        json_extract(e.json, '$.provenance.personId'), json_extract(e.json, '$.askedBy'))
      LEFT JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = COALESCE(
        m.author_agent_id, json_extract(e.json, '$.provenance.agentId'))
      WHERE e.org_id = ${orgId} AND e.event_id IN ${sql.in(ids)}
      ORDER BY e.received_at, e.event_id`;
    return names.map((row) => `${noticeName(row.chat)} (from ${noticeName(row.from)})`);
  });

  const heldLane = Effect.fn("AvalonStop.heldLane")(function* (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
  ) {
    const [held] = yield* sql<{ chatId: string | null; leadName: string }>`
      SELECT COALESCE(json_extract(e.json, '$.chatId'), l.owner_chat_id) AS "chatId",
        l.name AS "leadName"
      FROM avalon_events e JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
      WHERE e.org_id = ${orgId} AND e.state = 'queued'
        AND json_extract(e.json, '$._heldFrom') = ${wakeupId}
      ORDER BY e.priority, e.received_at, e.event_id LIMIT 1`;
    return held === undefined || held.chatId === null
      ? undefined
      : { chatId: AvalonChatId.make(held.chatId), leadName: held.leadName };
  });
  const tellStopped = Effect.fn("AvalonStop.tellStopped")(function* (
    orgId: AvalonOrgId,
    wakeupId: AvalonWakeupId,
    chatId: AvalonChatId,
    body: string,
    createdAt: string,
  ) {
    const message = yield* chat.insertMessage({
      orgId,
      chatId,
      audience: "chat",
      messageId: AvalonMessageId.make(`${STORED_ID.stopped}${wakeupId}`),
      author: { _tag: "system" },
      kind: "text",
      body,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt,
      editedAt: null,
    });
    yield* sql.afterCommit(publish(orgId, [message]));
  });

  const settleStopped = Effect.fn("AvalonStop.settleStopped")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const [request] = yield* sql<{
            chatId: string | null;
            body: string | null;
            endedAt: string;
            runId: RunId;
            runStatus: "interrupted" | "cancelled" | "completed" | "failed";
            wakeupStatus: string;
          }>`
            SELECT json_extract(e.json, '$._stopRequest.chatId') AS "chatId",
              json_extract(e.json, '$._stopRequest.body') AS body, r.completed_at AS "endedAt",
              r.run_id AS "runId", r.status AS "runStatus", w.status AS "wakeupStatus"
            FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
            JOIN orchestration_v2_projection_runs r ON r.thread_id = w.thread_id
              AND r.run_id = json_extract(e.json, '$._stopRequest.runId')
            WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND e.state = 'done'
              AND r.status IN ('interrupted', 'cancelled', 'completed', 'failed')
              AND r.completed_at IS NOT NULL
              AND ${acceptedStop(sql)}
            ORDER BY e.event_id LIMIT 1`;
          if (request === undefined) return;
          if (request.runStatus === "failed" && request.wakeupStatus === "running") return;
          if (
            request.runStatus === "completed" ||
            (request.runStatus === "failed" && request.wakeupStatus !== "interrupted")
          ) {
            yield* clearStopRequest(orgId, wakeupId, request.runId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            return;
          }
          if (request.chatId !== null && request.body !== null)
            yield* tellStopped(
              orgId,
              wakeupId,
              AvalonChatId.make(request.chatId),
              request.body,
              request.endedAt,
            );
          yield* sql`UPDATE avalon_events SET json = json_remove(json, '$._stopRequest')
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'done'
              AND json_type(json, '$._stopRequest') = 'object'`;
        }),
      );
    },
    (effect, orgId, wakeupId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Avalon could not post a settled stop", { orgId, wakeupId, cause }),
        ),
      ),
  );

  /** Rewrites this pause's line in each owner chat from one fixed text to another. */
  const pauseLine = Effect.fn("AvalonStop.pauseLine")(function* (
    orgId: AvalonOrgId,
    pausedAt: number,
    from: string,
    to: string,
  ) {
    const changed = yield* sql<{ messageId: AvalonMessageId }>`UPDATE avalon_messages
      SET body = ${to}, edited_at = ${iso(yield* Clock.currentTimeMillis)}
      WHERE org_id = ${orgId} AND author_kind = 'system' AND status = 'posted'
        AND message_id = ${`${STORED_ID.pause}${pausedAt}:`} || chat_id AND body = ${from}
      RETURNING message_id AS "messageId"`;
    for (const { messageId } of changed) {
      const message = yield* chat.getMessage({ orgId, messageId });
      if (Option.isSome(message))
        yield* hub.publish({ type: "message.changed", orgId, message: message.value });
    }
  });

  /**
   * What still runs during the pause, per run: a live run on a thread the pause owns (`ownedThreads`)
   * or a task under one at any depth, until that run ends (an accepted stop doesn't end it); and a
   * linked environment's task. Undefined once nothing runs. Unpaused routines don't count: nothing
   * claims work while paused.
   */
  const stillRunning = Effect.fn("AvalonStop.stillRunning")(function* (orgId: AvalonOrgId) {
    const rows = yield* sql<{ agentId: AvalonAgentId | null }>`
      WITH RECURSIVE ${ownedThreads(sql, orgId)},
      tree(agent_id, thread_id, task) AS (
        SELECT agent_id, thread_id, 0 FROM owned
        UNION SELECT tree.agent_id, t.child_thread_id, 1 FROM tree
          JOIN orchestration_v2_projection_subagents t ON t.thread_id = tree.thread_id
          WHERE t.child_thread_id IS NOT NULL AND t.origin = 'app_owned'
      ),
      running(agent_id) AS (
        SELECT tree.agent_id FROM tree
        JOIN orchestration_v2_projection_runs r ON r.thread_id = tree.thread_id
        WHERE r.status IN ${sql.in(LIVE_RUN_STATUSES)}
          -- A task thread's stop holds its queued runs (an owned thread's cancels them). A held
          -- run starts only by a person's hand or when a run there completes unstopped.
          AND NOT (tree.task = 1 AND r.status = 'queued'
            AND json_extract(r.payload_json, '$.queueHeld') IS 1)
        UNION ALL
        -- A task in a linked environment ends here once its stop is accepted.
        SELECT tree.agent_id FROM tree
        JOIN orchestration_v2_projection_subagents t ON t.thread_id = tree.thread_id
        WHERE t.child_thread_id IS NULL AND t.origin = 'app_owned'
          AND json_type(t.payload_json, '$.remoteChild') = 'object'
          AND t.status IN ('pending', 'running', 'waiting')
      )
      SELECT DISTINCT agent_id AS "agentId" FROM running ORDER BY 1`;
    if (rows.length === 0) return undefined;
    const agents = rows.flatMap((row) => (row.agentId === null ? [] : [row.agentId]));
    return { agents, other: agents.length < rows.length } satisfies AvalonStillRunning;
  });

  /**
   * After a pause's fan-out or a run's end: clients read again, whatever happened. Once nothing
   * runs, the pause line, unless `post` is false because the fan-out itself failed.
   */
  const settle = Effect.fn("AvalonStop.settle")(
    function* (orgId: AvalonOrgId, pausedAt: number, post: boolean) {
      if (!post || (yield* stillRunning(orgId)) !== undefined) return;
      yield* publish(orgId, yield* notice(orgId, pausedAt));
      // A restart's catch-up that gave up said so on the pause line; it's true again now.
      yield* pauseLine(orgId, pausedAt, STOP_INCOMPLETE_NOTICE, PAUSED_NOTICE);
    },
    (effect, orgId) => Effect.ensuring(effect, refresh.touch(orgId, "stop")),
  );

  const fanOut = Effect.fn("AvalonStop.fanOut")(function* (orgId: AvalonOrgId, pausedAt: number) {
    // Whatever the fan-out did, clients read what still runs; a failed one posts no pause line.
    yield* fanOutOnly(orgId, pausedAt).pipe(
      Effect.onExit((exit) =>
        settle(orgId, pausedAt, Exit.isSuccess(exit)).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't read what a pause left running", { orgId, cause }),
          ),
        ),
      ),
    );
  });
  const fanOutOnly = Effect.fn("AvalonStop.fanOutOnly")(function* (
    orgId: AvalonOrgId,
    pausedAt: number,
  ) {
    if (attached === undefined) return;
    yield* attached.pause(orgId, pausedAt).pipe(
      Effect.tapCause((cause) => Effect.logError("Avalon stop fan-out failed", { orgId, cause })),
      Effect.mapError(({ stillRunning }) =>
        stillRunning === undefined
          ? unavailable
          : new AvalonChatError({
              reason: unavailable.reason,
              message: unavailable.message,
              stillRunning,
            }),
      ),
    );
  });

  const publish = Effect.fn("AvalonStop.publish")(function* (
    orgId: AvalonOrgId,
    messages: ReadonlyArray<AvalonMessage>,
  ) {
    for (const message of messages) yield* hub.publish({ type: "message.posted", orgId, message });
  });

  const pause = Effect.fn("AvalonStop.pause")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonOrgPauseInput,
  ) {
    return yield* withOrgLock(input.orgId, pauseLocked(people, input));
  }, Effect.mapError(mapError));
  const pauseLocked = Effect.fn("AvalonStop.pauseLocked")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonOrgPauseInput,
  ) {
    const result = yield* sql.withTransaction(
      Effect.gen(function* () {
        const person = yield* requireCompany(people, input.orgId);
        const now = yield* Clock.currentTimeMillis;
        const reason = input.reason ?? null;
        const inserted =
          yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by, reason)
            VALUES (${input.orgId}, 1, ${now}, ${person.personId}, ${reason})
            ON CONFLICT DO NOTHING RETURNING org_id`;
        const changed =
          inserted.length > 0
            ? inserted
            : yield* sql`UPDATE avalon_org_state SET stop_managed = 1, paused = 1, paused_at = ${now},
                paused_by = ${person.personId}, reason = ${reason}
              WHERE org_id = ${input.orgId} AND paused = 0 RETURNING org_id`;
        if (changed.length > 0)
          yield* sql`DELETE FROM avalon_session_seen WHERE org_id = ${input.orgId}`;
        // Mark live claimed events so an interrupted stop-all run that finishes after Resume
        // requeues unanswered work instead of marking it done.
        yield* sql`UPDATE avalon_events
          SET json = json_set(json, '$._orgPaused', 1)
          WHERE org_id = ${input.orgId} AND state = 'claimed'
            AND json_extract(json, '$._personStopped') IS NOT 1
            AND wakeup_id IN (
              SELECT wakeup_id FROM avalon_wakeups
              WHERE org_id = ${input.orgId} AND status = 'running'
            )`;
        return { state: yield* state(input.orgId) };
      }),
    );
    yield* checkLeadNoticeNow(input.orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    // The pause line waits until nothing runs, so it never says all stopped while work runs.
    if (!result.state.paused) return result.state;
    const pausedAt = DateTime.toEpochMillis(DateTime.makeUnsafe(result.state.pausedAt));
    yield* fanOut(input.orgId, pausedAt);
    return yield* withStillRunning(result.state);
  });
  const withStillRunning = Effect.fn("AvalonStop.withStillRunning")(function* (
    current: AvalonOrgState,
  ) {
    if (!current.paused) return current;
    const left = yield* stillRunning(current.orgId);
    return left === undefined ? current : { ...current, stillRunning: left };
  });

  const resume = Effect.fn("AvalonStop.resume")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonOrgResumeInput,
  ) {
    return yield* withOrgLock(input.orgId, resumeLocked(people, input));
  }, Effect.mapError(mapError));
  const resumeLocked = Effect.fn("AvalonStop.resumeLocked")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonOrgResumeInput,
  ) {
    const resumed = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* requireCompany(people, input.orgId);
        const [cleared] = yield* sql<{ pausedAt: number }>`SELECT paused_at AS "pausedAt"
          FROM avalon_org_state WHERE org_id = ${input.orgId} AND paused = 1 ORDER BY org_id`;
        if (cleared === undefined) return undefined;
        yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL, reason = NULL
          WHERE org_id = ${input.orgId} AND paused = 1`;
        yield* refresh.touch(input.orgId, "stop");
        // A pause resumed while work ran never posted its line; post it so the edit below says
        // which waiting work expired.
        const posted = new Set(
          (yield* notice(input.orgId, cleared.pausedAt)).map((message) => message.messageId),
        );
        const now = yield* Clock.currentTimeMillis;
        const expired = (yield* sql<{ eventId: string; receivedAt: number }>`UPDATE avalon_events
          SET state = 'expired'
          WHERE org_id = ${input.orgId} AND state = 'queued' AND queued_at < ${now - PAUSE_EXPIRY_MS}
            AND COALESCE(json_extract(json, '$.provenance._tag'), 'system') = 'system'
            AND tag NOT IN ('chat.message', 'widget.action', 'action.resolved', 'bills.read', 'task.finished')
            AND NOT COALESCE(tag = 'github' AND json_extract(json, '$.askedBy') IS NOT NULL, 0)
            AND NOT COALESCE(tag = 'deferral.due' AND (
              (json_extract(json, '$.subject.type') = 'ask' AND json_extract(json, '$.subject.ending') <> 'due')
              OR (json_extract(json, '$.subject.type') = 'question' AND (
                json_extract(json, '$.subject.answered') = 1 OR json_extract(json, '$.subject.undone') = 1
              ))
              OR json_extract(json, '$.subject.type') IN ('country', 'reminder', 'followup')
              OR json_extract(json, '$.subject.runId') LIKE '%:manual'
            ), 0)
            AND NOT COALESCE(tag = 'pulse' AND (
              json_extract(json, '$.rule.manual') = 1 OR json_extract(json, '$.checkIn.slot') LIKE '%:manual'
            ), 0)
          RETURNING event_id AS "eventId", received_at AS "receivedAt"`).toSorted(
          (a, b) =>
            a.receivedAt - b.receivedAt ||
            (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0),
        );
        yield* settleExpired(
          input.orgId,
          expired.map((row) => row.eventId),
        );
        const body = resumedNotice(expired.length);
        const names = yield* expiredNames(
          input.orgId,
          expired.slice(0, EXPIRED_IN_NOTICE).map((row) => row.eventId),
        );
        const more = expired.length - names.length;
        if (more > 0) names.push(`and ${more} more`);
        // A pause line can acquire readers before Resume. Never add names to a shared history.
        const changed = yield* sql<{ messageId: AvalonMessageId }>`UPDATE avalon_messages AS m
          SET body = CASE WHEN ${names.length > 0} AND EXISTS (
            SELECT 1 FROM avalon_chats c JOIN avalon_chat_members reader
              ON reader.org_id = c.org_id AND reader.chat_id = c.chat_id
              AND reader.principal_kind = 'person' AND reader.role = 'owner'
              AND reader.left_at IS NULL AND ${sql.literal(ownerLevelSql("reader.org_id", "reader.person_id"))}
            WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
              AND c.archived_at IS NULL AND c.task_record_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM avalon_chat_members other
                WHERE other.org_id = c.org_id AND other.chat_id = c.chat_id
                  AND other.principal_kind = 'person' AND other.person_id <> reader.person_id)
          ) THEN ${[body, ...names].join("\n")} ELSE ${body} END, edited_at = ${iso(now)}
          WHERE org_id = ${input.orgId} AND author_kind = 'system' AND status = 'posted'
            AND message_id = ${`${STORED_ID.pause}${cleared.pausedAt}:`} || chat_id
            AND body IN ${sql.in([PAUSED_NOTICE, OLD_PAUSED_NOTICE, STOP_INCOMPLETE_NOTICE])}
          RETURNING message_id AS "messageId"`;
        for (const { messageId } of changed) {
          const message = yield* chat.getMessage({ orgId: input.orgId, messageId });
          if (Option.isSome(message))
            yield* sql.afterCommit(
              hub.publish({
                type: posted.has(messageId) ? "message.posted" : "message.changed",
                orgId: input.orgId,
                message: message.value,
              }),
            );
        }
        return true;
      }),
    );
    if (resumed === true) {
      yield* queue.nudge(input.orgId);
      // Expired work no longer waits, so its working line goes too.
      if (Option.isSome(presence))
        for (const lead of yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId"
          FROM avalon_leads WHERE org_id = ${input.orgId} ORDER BY agent_id`)
          yield* syncQueued(presence.value, input.orgId, AvalonAgentId.make(lead.agentId)).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
      if (attached !== undefined) yield* attached.resume(input.orgId);
      yield* checkLeadNoticeNow(input.orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }
    return yield* state(input.orgId);
  });

  /** Reads what still runs for a paused org off the caller's fiber, under the org's lock. */
  const settleLater = (orgId: AvalonOrgId) =>
    Effect.suspend(() => {
      // A fan-out holding the org's lock must not hold up the watch's events.
      if (settling.has(orgId)) return Effect.void;
      const mine = {};
      settling.set(orgId, mine);
      const done = Effect.sync(() => {
        if (settling.get(orgId) === mine) settling.delete(orgId);
      });
      return withOrgLock(
        orgId,
        Effect.gen(function* () {
          yield* done;
          const current = yield* state(orgId);
          if (current.paused) yield* settle(orgId, DateTime.toEpochMillis(current.pausedAt), true);
        }),
      ).pipe(
        Effect.ensuring(done),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't read what a pause left running", { orgId, cause }),
        ),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    });

  return AvalonStop.of({
    isPaused: Effect.fn("AvalonStop.isPaused")((orgId) =>
      isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    ),
    view: Effect.fn("AvalonStop.view")(function* (people, orgId) {
      const person = yield* member(people, orgId);
      const current = yield* withStillRunning(yield* state(orgId));
      // Any member sees whether Avalon is stopped; why, in the owner's words, is his.
      const ownsOrg = yield* isOrgOwner(orgId, person.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      if (ownsOrg || !current.paused) return current;
      const { stillRunning: left, ...rest } = current;
      if (left === undefined) return { ...rest, reason: null };
      // The owner level sees every agent; anyone else, by name only the agents they own.
      const theirs = new Set(
        left.agents.length === 0
          ? []
          : (yield* sql<{ agentId: AvalonAgentId }>`SELECT agent_id AS "agentId" FROM avalon_agents
              WHERE org_id = ${orgId} AND owner_person_id = ${person.personId}
                AND agent_id IN ${sql.in(left.agents)} ORDER BY agent_id`).map(
              (row) => row.agentId,
            ),
      );
      const agents = left.agents.filter((agentId) => theirs.has(agentId));
      const hiddenAgents = left.agents.length - agents.length;
      return {
        ...rest,
        reason: null,
        stillRunning: { agents, other: left.other, ...(hiddenAgents > 0 ? { hiddenAgents } : {}) },
      };
    }, Effect.mapError(mapError)),
    pause,
    resume,
    abortTurns: Effect.fn("AvalonStop.abortTurns")(function* (orgId, wakeupIds) {
      const abort = attached?.abort;
      // Without the lead runtime nothing runs them; its recovery finds the mark.
      if (abort === undefined) return;
      yield* Effect.forEach(
        wakeupIds,
        (wakeupId) =>
          abort(orgId, wakeupId).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon could not stop an aborted wake-up", {
                orgId,
                wakeupId,
                cause,
              }),
            ),
          ),
        { discard: true },
      );
    }),
    steerMessageChange: Effect.fn("AvalonStop.steerMessageChange")(
      function* (orgId, wakeupIds, input) {
        const steer = attached?.steerMessageChange;
        if (steer === undefined) return;
        yield* Effect.forEach(
          wakeupIds,
          (wakeupId) =>
            steer(orgId, wakeupId, input).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon could not steer a message-change wake-up", {
                  orgId,
                  wakeupId,
                  cause,
                }),
              ),
            ),
          { discard: true },
        );
      },
    ),
    stopAsked: Effect.fn("AvalonStop.stopAsked")(
      function* (orgId, wakeupId, personId) {
        const interrupt = attached?.interrupt;
        if (interrupt === undefined) return;
        yield* interrupt(orgId, wakeupId, personId, true);
      },
      (effect, orgId, wakeupId) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not stop a quiet run", { orgId, wakeupId, cause }),
          ),
          Effect.forkIn(scope),
          Effect.asVoid,
        ),
    ),
    interrupt: Effect.fn("AvalonStop.interrupt")(function* (people, input) {
      const person = yield* member(people, input.orgId);
      const may = yield* Effect.gen(function* () {
        const rule = yield* avalonStopRule({
          orgId: input.orgId,
          personId: person.personId,
          target: { wakeupId: input.wakeupId },
        });
        if (rule !== "own_turns") return rule;
        const starter = yield* stopStarter(input.orgId, input.wakeupId);
        return starter?.personId === person.personId ? "allowed" : "not_theirs";
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      // Someone not in the run's group hears what a missing run gets, so its existence stays private.
      if (may === "not_theirs" || may === "hidden") return yield* notTheirTurn;
      if (attached?.interrupt === undefined) return yield* unavailable;
      const lane = yield* heldLane(input.orgId, input.wakeupId);
      const outcome = yield* attached
        .interrupt(input.orgId, input.wakeupId, person.personId)
        .pipe(Effect.mapError(() => unavailable));
      if (outcome === "held" && lane !== undefined)
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const body = yield* stoppedBody(sql, input.orgId, person.personId, lane.leadName);
              if (body !== undefined)
                yield* tellStopped(
                  input.orgId,
                  input.wakeupId,
                  lane.chatId,
                  body,
                  iso(yield* Clock.currentTimeMillis),
                );
            }),
          )
          .pipe(
            Effect.catchCause((cause) => Effect.logWarning("Avalon stop line failed", { cause })),
          );
      return { interrupted: outcome !== false };
    }, Effect.mapError(mapError)),
    stopAll: Effect.fn("AvalonStop.stopAll")(function* (people, input) {
      const [found] = yield* sql<{ orgId: AvalonOrgId }>`SELECT org_id AS "orgId"
        FROM avalon_chats
        WHERE chat_id = ${input.chatId} AND archived_at IS NULL ORDER BY chat_id LIMIT 1`;
      if (found === undefined) return yield* notFound;
      const person = yield* member(people, found.orgId);
      if (
        !(yield* actorCanSeeChat(person, input.chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* notFound;
      const rule = yield* avalonStopRule({
        orgId: found.orgId,
        personId: person.personId,
        target: { chatId: input.chatId },
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (rule === "hidden") return yield* notFound;
      const stopsAny = rule === "allowed";
      const messageFilter = input.messageId ?? null;
      const { cancelled, agents, running } = yield* sql.withTransaction(
        Effect.gen(function* () {
          const wakeups = yield* sql<{
            wakeupId: AvalonWakeupId;
          }>`SELECT DISTINCT w.wakeup_id AS "wakeupId"
            FROM avalon_wakeups w
            JOIN avalon_events e ON e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
            WHERE w.org_id = ${found.orgId} AND w.status = 'running' AND e.state = 'claimed'
              AND json_extract(e.json, '$.chatId') = ${input.chatId}
              AND (${messageFilter} IS NULL OR json_extract(e.json, '$.messageId') = ${messageFilter})
            ORDER BY w.started_at, w.wakeup_id`;
          const running: Array<AvalonWakeupId> = [];
          for (const { wakeupId } of wakeups) {
            if (!stopsAny) {
              const starter = yield* stopStarter(found.orgId, wakeupId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              );
              if (starter?.personId !== person.personId) continue;
            }
            running.push(wakeupId);
          }
          if (running.length > 0 && attached?.interrupt === undefined) return yield* unavailable;
          const expired = yield* sql<{
            eventId: string;
            agentId: AvalonAgentId;
            messageId: string | null;
            personId: string | null;
          }>`UPDATE avalon_events
            SET state = 'expired', json = json_set(json, '$._stoppedBy', ${person.personId})
            WHERE org_id = ${found.orgId} AND state = 'queued'
              AND json_extract(json, '$.chatId') = ${input.chatId}
              AND (${messageFilter} IS NULL OR json_extract(json, '$.messageId') = ${messageFilter})
              AND (${stopsAny ? 1 : 0} = 1 OR json_extract(json, '$.provenance.personId') = ${person.personId})
            RETURNING event_id AS "eventId", agent_id AS "agentId",
              json_extract(json, '$.messageId') AS "messageId",
              CASE WHEN json_extract(json, '$.provenance._tag') = 'human'
                THEN json_extract(json, '$.provenance.personId') ELSE NULL END AS "personId"`;
          yield* settleExpired(
            found.orgId,
            expired.map((row) => row.eventId),
          );
          const droppedForOthers = new Map<string, AvalonPersonId>();
          for (const row of expired) {
            if (
              row.messageId !== null &&
              row.personId !== null &&
              row.personId !== person.personId &&
              !droppedForOthers.has(row.messageId)
            ) {
              droppedForOthers.set(row.messageId, AvalonPersonId.make(row.personId));
            }
          }
          if (droppedForOthers.size > 0) {
            const [stopperRow] = yield* sql<{ name: string }>`SELECT display_name AS name
              FROM avalon_people WHERE org_id = ${found.orgId} AND person_id = ${person.personId}`;
            const noticeServices = Effect.provideContext(
              Context.make(SqlClient.SqlClient, sql).pipe(
                Context.add(Chat.AvalonChatRepository, chat),
                Context.add(Hub.AvalonChatHub, hub),
              ),
            );
            for (const [droppedMessageId, authorPersonId] of droppedForOthers) {
              const messageId = AvalonMessageId.make(droppedMessageId);
              yield* unansweredNotice(
                { orgId: found.orgId, chatId: input.chatId, messageId, personId: authorPersonId },
                AvalonMessageId.make(`${STORED_ID.stopUnanswered}${messageId}`),
                { kind: "stopped", stoppedBy: stopperRow?.name },
              ).pipe(noticeServices);
            }
          }
          return {
            cancelled: expired.length,
            agents: [...new Set(expired.map((row) => row.agentId))],
            running,
          };
        }),
      );
      if (Option.isSome(presence)) {
        for (const agentId of agents) {
          yield* syncQueued(presence.value, found.orgId, agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
        }
      }
      let interrupted = 0;
      for (const wakeupId of running) {
        if (attached?.interrupt === undefined) return yield* unavailable;
        const lane = yield* heldLane(found.orgId, wakeupId);
        const outcome = yield* attached
          .interrupt(found.orgId, wakeupId, person.personId)
          .pipe(Effect.mapError(() => unavailable));
        if (outcome === "held" && lane !== undefined) {
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                const body = yield* stoppedBody(sql, found.orgId, person.personId, lane.leadName);
                if (body !== undefined)
                  yield* tellStopped(
                    found.orgId,
                    wakeupId,
                    lane.chatId,
                    body,
                    iso(yield* Clock.currentTimeMillis),
                  );
              }),
            )
            .pipe(
              Effect.catchCause((cause) => Effect.logWarning("Avalon stop line failed", { cause })),
            );
        }
        if (outcome !== false) interrupted += 1;
      }
      return { interrupted, cancelled };
    }, Effect.mapError(mapError)),
    settleStopped,
    recheck: Effect.fn("AvalonStop.recheck")(
      function* () {
        const orgs = yield* sql<{
          orgId: AvalonOrgId;
        }>`SELECT org_id AS "orgId" FROM avalon_org_state
          WHERE paused = 1 ORDER BY org_id`;
        for (const { orgId } of orgs) yield* settleLater(orgId);
      },
      // A failed read dies so the watch's reconnect runs the check again: nothing else covers the gap.
      Effect.orDie,
    ),
    runEnded: Effect.fn("AvalonStop.runEnded")(
      function* (threadId) {
        // Nothing paused, the usual case, ends at the first table.
        const orgs = yield* sql<{ orgId: AvalonOrgId }>`
          WITH RECURSIVE up(thread_id) AS (
            SELECT ${threadId}
            UNION SELECT t.thread_id FROM orchestration_v2_projection_subagents t
              JOIN up ON t.child_thread_id = up.thread_id WHERE t.origin = 'app_owned'
          )
          SELECT s.org_id AS "orgId" FROM avalon_org_state s
          WHERE s.paused = 1 AND EXISTS (SELECT 1 FROM up WHERE up.thread_id IN (
            SELECT thread_id FROM avalon_leads WHERE org_id = s.org_id
            UNION ALL SELECT thread_id FROM avalon_dream_runs WHERE org_id = s.org_id
            UNION ALL SELECT thread_id FROM avalon_agent_threads WHERE org_id = s.org_id))
          ORDER BY s.org_id`;
        for (const { orgId } of orgs) yield* settleLater(orgId);
      },
      (effect, threadId) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't read what a pause left running", {
              threadId,
              cause,
            }),
          ),
        ),
    ),
    attach: Effect.fn("AvalonStop.attach")(function* (next) {
      // Startup recovery runs after T3 reconciles provider runs left open by the old process.
      const pending = yield* sql<{
        orgId: AvalonOrgId;
        wakeupId: AvalonWakeupId;
        runId: RunId;
        accepted: number;
      }>`
        SELECT DISTINCT e.org_id AS "orgId", e.wakeup_id AS "wakeupId",
          json_extract(e.json, '$._stopRequest.runId') AS "runId", ${acceptedStop(sql)} AS accepted
        FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
        WHERE e.state = 'done' AND json_type(e.json, '$._stopRequest') = 'object'
        ORDER BY e.org_id, e.wakeup_id`.pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Avalon could not read pending stop lines", { cause }).pipe(
            Effect.as([]),
          ),
        ),
      );
      for (const { orgId, wakeupId, runId, accepted } of pending) {
        if (accepted) yield* settleStopped(orgId, wakeupId);
        else
          yield* clearStopRequest(orgId, wakeupId, runId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catchCause((cause) =>
              Effect.logError("Avalon could not clear an unaccepted stop", {
                orgId,
                wakeupId,
                cause,
              }),
            ),
          );
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          attached = next;
        }),
        () =>
          Effect.sync(() => {
            if (attached === next) attached = undefined;
          }),
      );
      // A pause from before a restart still owes its fan-out to work recovered since, and a
      // resume that ran detached or failed its resumeAll still owes the routines theirs.
      const orgs = yield* sql<{
        orgId: AvalonOrgId;
        // Startup scan across orgs on purpose; each org is then handled under its own lock.
      }>`SELECT org_id AS "orgId" FROM avalon_org_state WHERE stop_managed = 1 ORDER BY org_id`.pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Avalon stop catch-up unavailable", { cause }).pipe(Effect.as([])),
        ),
      );
      const catchUp = (orgId: AvalonOrgId) =>
        withOrgLock(
          orgId,
          Effect.gen(function* () {
            const current = yield* state(orgId);
            if (current.pausedAt !== null)
              yield* fanOut(orgId, DateTime.toEpochMillis(current.pausedAt));
            else yield* next.resume(orgId);
          }),
        );
      // Still paused with work it couldn't stop: the owner's pause line says so.
      const gaveUp = (orgId: AvalonOrgId) =>
        withOrgLock(
          orgId,
          Effect.gen(function* () {
            const current = yield* state(orgId);
            if (current.pausedAt === null) return;
            const pausedAt = DateTime.toEpochMillis(current.pausedAt);
            // A pause that never posted its line, as work still ran, gets one saying so.
            yield* publish(orgId, yield* notice(orgId, pausedAt, STOP_INCOMPLETE_NOTICE));
            yield* pauseLine(orgId, pausedAt, PAUSED_NOTICE, STOP_INCOMPLETE_NOTICE);
          }),
        );
      // Nobody is waiting on a restart's catch-up, so a run it couldn't stop is tried 20 more
      // times, a second apart at first and 30 seconds at most (about eight minutes in all);
      // each try reads the pause afresh.
      for (const { orgId } of orgs)
        yield* catchUp(orgId).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("Avalon stop catch-up failed; trying again", { orgId, cause }).pipe(
              Effect.andThen(
                Effect.sleep(CATCH_UP_FIRST_RETRY).pipe(
                  Effect.andThen(
                    catchUp(orgId).pipe(
                      Effect.retry({
                        schedule: CATCH_UP_RETRY,
                        times: 19,
                        while: () =>
                          Effect.as(
                            Effect.logWarning("Avalon stop catch-up failed again", { orgId }),
                            true,
                          ),
                      }),
                    ),
                  ),
                  Effect.catchCause((last) =>
                    Effect.logError("Avalon stop catch-up gave up", { orgId, cause: last }).pipe(
                      Effect.andThen(gaveUp(orgId)),
                      Effect.catchCause((told) =>
                        Effect.logError("Avalon couldn't mark the pause line", {
                          orgId,
                          cause: told,
                        }),
                      ),
                    ),
                  ),
                  Effect.forkScoped,
                ),
              ),
            ),
          ),
        );
    }),
  });
});

export const layer = Layer.effect(AvalonStop, make);

const stoppedBody = Effect.fn("AvalonStop.stoppedBody")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  leadName: string,
) {
  const [who] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`;
  return who === undefined ? undefined : `${who.name} stopped ${leadName}.`;
});

export const clearStopRequest = Effect.fn("AvalonStop.clearStopRequest")(function* (
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
  runId: RunId,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_events SET state = CASE WHEN EXISTS (
      SELECT 1 FROM avalon_wakeups w WHERE w.org_id = ${orgId}
        AND w.wakeup_id = ${wakeupId} AND w.status = 'running'
    ) THEN 'claimed' ELSE 'done' END,
      json = json_remove(json, '$._personStopped', '$._personStoppedBy', '$._stopRequest')
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'done'
      AND json_extract(json, '$._stopRequest.runId') = ${runId}`;
});

export const requestedStopRun = Effect.fn("AvalonStop.requestedStopRun")(function* (
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [request] = yield* sql<{
    runId: string;
  }>`SELECT json_extract(json, '$._stopRequest.runId') AS "runId"
    FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
      AND state = 'done' AND json_type(json, '$._stopRequest.runId') = 'text'
    ORDER BY event_id LIMIT 1`;
  return request === undefined ? undefined : RunId.make(request.runId);
});

const isLive = (run: OrchestrationV2Run) =>
  run.status === "queued" || ThreadManagement.isActiveRun(run);
/** `isLive` as stored, for reading what still runs. */
const LIVE_RUN_STATUSES: ReadonlyArray<string> = [
  "queued",
  ...ThreadManagement.ACTIVE_RUN_STATUSES,
];
/**
 * The threads a pause stops and counts, as `owned(thread_id, agent_id)`: agents', running tidy-ups',
 * open sessions', and an ended tidy-up or session with a live run on it or under it through the
 * app's own tasks only (as the stop walks); a task's held run keeps none.
 */
const ownedThreads = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) => sql`
  down(root, thread_id) AS (
    SELECT thread_id, thread_id FROM avalon_dream_runs WHERE org_id = ${orgId} AND thread_id IS NOT NULL
    UNION SELECT thread_id, thread_id FROM avalon_agent_threads WHERE org_id = ${orgId}
    UNION SELECT down.root, t.child_thread_id FROM down
      JOIN orchestration_v2_projection_subagents t ON t.thread_id = down.thread_id
    WHERE t.child_thread_id IS NOT NULL AND t.origin = 'app_owned'
  ),
  live_root(thread_id) AS (
    SELECT down.root FROM down
      JOIN orchestration_v2_projection_runs r ON r.thread_id = down.thread_id
    WHERE r.status IN ${sql.in(LIVE_RUN_STATUSES)}
      AND NOT (down.thread_id <> down.root AND r.status = 'queued'
        AND json_extract(r.payload_json, '$.queueHeld') IS 1)
  ),
  owned(thread_id, agent_id) AS (
    SELECT thread_id, agent_id FROM avalon_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL
    UNION SELECT thread_id, NULL FROM avalon_dream_runs WHERE org_id = ${orgId} AND thread_id IS NOT NULL
      AND (status = 'running' OR thread_id IN (SELECT thread_id FROM live_root))
    UNION SELECT thread_id, agent_id FROM avalon_agent_threads WHERE org_id = ${orgId}
      AND (ended_at IS NULL OR thread_id IN (SELECT thread_id FROM live_root))
  )`;
type ThreadRuns = Pick<OrchestrationV2ThreadProjection, "thread" | "runs">;
/**
 * Interrupts each of the thread's live runs, newest first so a queued one can't start behind the
 * stop, then stops its delegated tasks, even when a run's stop failed.
 */
const stopThreadTree = Effect.fn("AvalonStop.stopThreadTree")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  input: {
    readonly projection: ThreadRuns;
    readonly runCommandId: (runId: RunId) => CommandId;
    readonly tasksCommandId: CommandId;
    readonly reason: string;
  },
) {
  const { projection, reason } = input;
  const runs = yield* Effect.forEach(projection.runs.filter(isLive).toReversed(), (run) =>
    threads
      .interruptThread({
        projectId: projection.thread.projectId,
        threadId: projection.thread.id,
        runId: run.id,
        commandId: input.runCommandId(run.id),
        reason,
      })
      .pipe(Effect.exit),
  );
  const tasks = yield* threads
    .stopDelegatedTasks({ threadId: projection.thread.id, commandId: input.tasksCommandId, reason })
    .pipe(Effect.exit);
  const failures = [
    ...runs.flatMap((exit) => (Exit.isFailure(exit) ? [exit.cause] : [])),
    ...(Exit.isFailure(tasks) ? [tasks.cause] : []),
  ];
  if (failures.length > 0)
    return yield* Effect.failCause(failures.reduce((all, next) => Cause.combine(all, next)));
});

export const isMissingThread = (error: { readonly _tag: string; readonly cause?: unknown }) =>
  error._tag === "OrchestratorProjectionError" &&
  typeof error.cause === "object" &&
  error.cause !== null &&
  (error.cause as { readonly _tag?: unknown })._tag === "ProjectionStoreThreadNotFoundError";

/** The lead runtime's fan-out: agent and dream runs and their delegated tasks, then routines. */
export const makeFanOut = Effect.fn("AvalonStop.makeFanOut")(function* (
  routines: Option.Option<Routines.AvalonRoutines["Service"]>,
) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const queue = yield* Queue.AvalonEventQueue;
  const care = yield* Effect.serviceOption(AvalonHostCare);
  // The engine answers a command id it has seen without trying it again, and recovery keeps run
  // ids across a restart, so every press (and a restart's replay) stops under ids of its own.
  const boot = (yield* Random.nextInt).toString(36);
  let presses = 0;
  return {
    pause: Effect.fn("AvalonStop.fanOut.pause")(function* (orgId: AvalonOrgId, pausedAt: number) {
      presses += 1;
      const press = `${boot}.${presses}`;
      const failed = (cause: unknown) => new AvalonStopFanOutError({ orgId, cause });
      // Routines and agent runs stop side by side.
      const routinesPaused = Option.isSome(routines)
        ? Effect.exit(routines.value.pauseAll(orgId))
        : Effect.succeed(Exit.void);
      const leadsStopped = Effect.gen(function* () {
        const rows = yield* sql<{ threadId: string; agentId: AvalonAgentId | null }>`
          WITH RECURSIVE ${ownedThreads(sql, orgId)}
          SELECT thread_id AS "threadId", agent_id AS "agentId" FROM owned ORDER BY 1, 2`.pipe(
          Effect.mapError(failed),
          Effect.exit,
        );
        if (Exit.isFailure(rows)) return { rows: undefined, exits: [rows] };
        const exits = yield* Effect.forEach(
          rows.value,
          (row) =>
            Effect.gen(function* () {
              const threadId = ThreadId.make(row.threadId);
              // A thread that doesn't exist yet has nothing to stop; any other failure counts.
              const projection = yield* threads.getThreadProjection(threadId).pipe(
                Effect.asSome,
                Effect.catchIf(isMissingThread, () => Effect.succeedNone),
              );
              if (Option.isNone(projection)) return;
              yield* stopThreadTree(threads, {
                projection: projection.value,
                runCommandId: (runId) =>
                  CommandId.make(`${STORED_ID.stop}${threadId}:${pausedAt}:${runId}:${press}`),
                tasksCommandId: CommandId.make(
                  `${STORED_ID.stopTasks}${threadId}:${pausedAt}:${press}`,
                ),
                reason: STOP_REASON,
              });
            }).pipe(Effect.exit),
          { concurrency: "unbounded" },
        );
        return { rows: rows.value, exits };
      });
      const [routineExit, leads] = yield* Effect.all([routinesPaused, leadsStopped], {
        concurrency: "unbounded",
      });
      const failures: Array<Cause.Cause<unknown>> = [];
      const exits: ReadonlyArray<Exit.Exit<unknown, unknown>> = [routineExit, ...leads.exits];
      for (const exit of exits) if (Exit.isFailure(exit)) failures.push(exit.cause);
      if (failures.length === 0) return;
      const cause = failures.reduce((all, next) => Cause.combine(all, next));
      // Without the thread list, which work still runs is unknown.
      if (leads.rows === undefined) return yield* failed(cause);
      const agents = new Set<AvalonAgentId>();
      let other = Exit.isFailure(routineExit);
      for (const [index, exit] of leads.exits.entries()) {
        if (Exit.isSuccess(exit)) continue;
        const agentId = leads.rows[index]?.agentId ?? null;
        if (agentId === null) other = true;
        else agents.add(agentId);
      }
      return yield* new AvalonStopFanOutError({
        orgId,
        cause,
        stillRunning: { agents: [...agents].toSorted(), other },
      });
    }),
    interrupt: Effect.fn("AvalonStop.fanOut.interrupt")(function* (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
      personId: AvalonPersonId,
      quietCard = false,
    ) {
      const failed = (cause: unknown) => new AvalonStopFanOutError({ orgId, cause });
      const [row] = yield* sql<{ threadId: string; runId: string | null; agentId: AvalonAgentId }>`
        SELECT thread_id AS "threadId", run_id AS "runId", agent_id AS "agentId" FROM avalon_wakeups
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running'
          AND thread_id IS NOT NULL AND (${quietCard ? 1 : 0} = 0 OR aborted_at IS NULL)
        ORDER BY wakeup_id`.pipe(Effect.mapError(failed));
      const rule = yield* avalonStopRule({ orgId, personId, target: { wakeupId } }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(failed),
      );
      if (rule === "hidden") return false;
      if (row === undefined) {
        if (quietCard || rule !== "allowed") return false;
        // Not running: a turn a trouble holds for later is dropped instead, and its notice redrawn.
        const dropped = yield* queue.dropHeld(orgId, wakeupId).pipe(Effect.mapError(failed));
        if (dropped > 0 && Option.isSome(care)) yield* care.value.refresh(orgId);
        return dropped > 0 ? "held" : false;
      }
      const threadId = ThreadId.make(row.threadId);
      const projection = yield* threads.getThreadProjection(threadId).pipe(Effect.mapError(failed));
      const belongsToWakeup = (candidate: OrchestrationV2Run) =>
        candidate.id === row.runId ||
        candidate.userMessageId === wakeupMessageId(wakeupId) ||
        isAdoptedRunMessage(wakeupId, candidate.userMessageId);
      const run =
        projection.runs.findLast(
          (candidate) => ThreadManagement.isActiveRun(candidate) && belongsToWakeup(candidate),
        ) ??
        (quietCard
          ? undefined
          : projection.runs.findLast(
              (candidate) => candidate.status === "queued" && belongsToWakeup(candidate),
            ));
      if (run === undefined) return false;
      const projectId = projection.thread.projectId;
      const commandId = CommandId.make(`${STORED_ID.ownerStop}${wakeupId}:${run.id}`);
      const requested = yield* Effect.gen(function* () {
        const marked = yield* sql.withTransaction(
          Effect.gen(function* () {
            // The rule again inside the claim, so a change of access since the request counts.
            const now = yield* avalonStopRule({ orgId, personId, target: { wakeupId } });
            if (now === "hidden") return false;
            // The stalled-run card checked whom it asked; any other Stop is its starter's.
            if (now === "own_turns" && !quietCard) {
              const starter = yield* stopStarter(orgId, wakeupId);
              if (starter?.personId !== personId) return false;
            }
            if (yield* Queue.wasPersonStopped({ orgId, wakeupId })) return false;
            // A run with nowhere to say so is still stopped; it only gets no line.
            const lane = Option.getOrUndefined(
              yield* laneFor({ orgId, agentId: row.agentId, wakeupId }),
            );
            const body =
              lane === undefined
                ? undefined
                : yield* stoppedBody(sql, orgId, personId, lane.leadName);
            // Persist attribution with the reply fence, before the provider can settle.
            const released = yield* sql`UPDATE avalon_events
              SET state = 'done', json = json_set(json, '$._personStopped', 1, '$._personStoppedBy', ${personId},
                '$._stopRequest',
                json_object('runId', ${run.id}, 'commandId', ${commandId}, 'personId', ${personId},
                  'chatId', ${lane?.chatId ?? null}, 'body', ${body ?? null}))
              WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
                AND EXISTS (SELECT 1 FROM avalon_wakeups w JOIN orchestration_v2_projection_runs r
                  ON r.thread_id = w.thread_id AND r.run_id = ${run.id}
                  WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId} AND w.status = 'running'
                    AND w.settled_at IS NULL AND (${quietCard ? 1 : 0} = 0 OR w.aborted_at IS NULL)
                    AND r.status IN ${sql.in(["queued", ...ThreadManagement.ACTIVE_RUN_STATUSES])})
              RETURNING event_id`;
            return released.length > 0;
          }),
        );
        if (!marked) return false;
        const result = yield* threads
          .interruptThread({
            projectId,
            threadId,
            runId: run.id,
            commandId,
          })
          .pipe(Effect.exit);
        if (Exit.isSuccess(result) && result.value.type === "interrupt_requested") return true;
        yield* clearStopRequest(orgId, wakeupId, run.id);
        if (Exit.isFailure(result)) return yield* Effect.failCause(result.cause);
        return false;
      }).pipe(
        Effect.uninterruptible,
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(failed),
      );
      if (!requested) return false;
      if (!quietCard) return "requested";
      const settled = yield* threads
        .waitForThread({ projectId, threadId, runId: run.id, timeoutMs: 30_000 })
        .pipe(Effect.mapError(failed));
      if (settled.timedOut && settled.run !== null && ThreadManagement.isActiveRun(settled.run)) {
        // The thread may still own tasks from a different wake-up; a card cannot stop those.
        yield* Effect.gen(function* () {
          const { runs, subagents } = yield* threads.getThreadRecords(threadId, [
            "runs",
            "subagents",
          ]);
          const target = runs.find((candidate) => candidate.id === settled.run?.id);
          if (
            target === undefined ||
            !ThreadManagement.isActiveRun(target) ||
            !belongsToWakeup(target)
          )
            return;
          const ownedRuns = new Set(runs.filter(belongsToWakeup).map((candidate) => candidate.id));
          if (
            subagents.some(
              (task) =>
                task.origin === "app_owned" &&
                (task.status === "idle" || isOrchestrationV2WorkActive(task.status)) &&
                (task.runId === null || !ownedRuns.has(task.runId)),
            )
          )
            return;
          yield* threads.stopDelegatedTasks({
            threadId,
            commandId: CommandId.make(`${STORED_ID.quietStop}${wakeupId}`),
          });
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not stop a stuck turn's tasks", { threadId, cause }),
          ),
        );
        yield* threads
          .forceStopThread({ threadId, runId: settled.run.id })
          .pipe(Effect.mapError(failed));
      }
      return "requested";
    }),
    resume: Effect.fn("AvalonStop.fanOut.resume")(function* (orgId: AvalonOrgId) {
      if (Option.isSome(routines))
        yield* routines.value
          .resumeAll(orgId)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon routines could not resume", { orgId, cause }),
            ),
          );
    }),
  } satisfies AvalonStopFanOut;
});
