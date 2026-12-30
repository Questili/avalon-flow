import {
  type AvalonAgentId,
  AvalonChatId,
  type AvalonOrgId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  type MessageId,
  type NodeId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { reconnect } from "../followDomainEvents.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import { SHARED_THREAD_PREFIX } from "./Audience.ts";
import { hashedEventId } from "./eventIds.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import { wakeupOfRun } from "../chat/wakeupRuns.ts";
import { markOutside, stampEvent } from "./OutsideContent.ts";
import { finishedTasksStamp } from "./outsideWork.ts";
import { isHelperRun } from "./helperTurn.ts";
import { OWNER_CHAT_THREAD_PREFIX } from "./sessionAudience.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";

/**
 * The run T3 started for a finished-task notice, or its restart or usage-limit continuation,
 * while it is still queued or running: the run a `task.finished` wake-up takes over.
 */
const liveWakeRun = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  messageId: MessageId,
): OrchestrationV2Run | undefined => {
  const chain = new Set<string>();
  for (const run of runs.toSorted((a, b) => a.ordinal - b.ordinal))
    if (
      run.userMessageId === messageId ||
      (run.restartContinuationOfRunId !== undefined && chain.has(run.restartContinuationOfRunId)) ||
      (run.usageLimitContinuationOfRunId !== undefined &&
        chain.has(run.usageLimitContinuationOfRunId))
    )
      chain.add(run.id);
  return runs
    .filter(
      (run) =>
        chain.has(run.id) &&
        ((run.status === "queued" && run.queueHeld !== true) || ThreadManagement.isActiveRun(run)),
    )
    .toSorted((a, b) => b.ordinal - a.ordinal)[0];
};

/**
 * Where a finished-task notice stands for the wake-up that claims it: T3's run for it is `live`
 * (take it over); T3 steered it into a run already going, which `saw` it; or no run answered it
 * and it is `missed` (a fresh turn tells the agent).
 */
export const noticeState = (
  records: {
    readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
  },
  messageId: MessageId,
):
  | { readonly _tag: "live"; readonly run: OrchestrationV2Run }
  | { readonly _tag: "seen" | "missed" } => {
  const run = liveWakeRun(records.runs, messageId);
  if (run !== undefined) return { _tag: "live", run };
  const into = records.messages.find((message) => message.id === messageId)?.runId;
  const steered =
    into !== null &&
    into !== undefined &&
    records.runs.find((candidate) => candidate.id === into)?.userMessageId !== messageId;
  return { _tag: steered ? "seen" : "missed" };
};

/**
 * A task's reporter goes to its original chat only while that chat can still hear the work.
 * A task discussion is shared even before its next reader joins: keep the Work link but
 * report privately, as for an owner-chat thread retired when a new reader joined.
 */
export const taskChat = Effect.fn("AvalonTaskWake.taskChat")(function* (threadId: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    orgId: AvalonOrgId;
    agentId: AvalonAgentId;
    chatId: string;
    recordId: string | null;
  }>`
    SELECT t.org_id AS "orgId", t.agent_id AS "agentId",
      c.task_record_id AS "recordId",
      CASE WHEN t.chat_id IS NULL OR c.task_record_id IS NOT NULL
        OR (t.ended_at IS NOT NULL
          AND substr(t.thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) = ${OWNER_CHAT_THREAD_PREFIX})
        OR EXISTS (SELECT 1 FROM avalon_chat_members m
          WHERE m.org_id = t.org_id AND m.chat_id = t.chat_id AND m.principal_kind = 'person'
            AND NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))})
        THEN l.owner_chat_id ELSE t.chat_id END AS "chatId"
    FROM avalon_agent_threads t
    JOIN avalon_leads l ON l.org_id = t.org_id AND l.agent_id = t.agent_id
    LEFT JOIN avalon_chats c ON c.org_id = t.org_id AND c.chat_id = t.chat_id
    WHERE t.thread_id = ${threadId}
    ORDER BY t.org_id, t.agent_id LIMIT 1`;
  return row === undefined ? undefined : { ...row, chatId: AvalonChatId.make(row.chatId) };
});

type TaskNotice = {
  readonly taskIds: ReadonlyArray<NodeId>;
  /** The run that handed the tasks out, when T3 names it. */
  readonly parentRunId?: string;
  readonly question?: RuntimeRequestId;
};

/**
 * What T3 tells a thread of the tasks it delegated: that they ended, or that one asks something
 * (`DelegatedTaskQuestionReactor`, whose message id ends in the request's).
 */
const taskNotice = (message: OrchestrationV2ConversationMessage): TaskNotice | undefined => {
  if (message.delegatedCompletion !== undefined) return message.delegatedCompletion;
  const source = message.notification?.source;
  const asks = `message:delegated-task-question:${message.threadId}:`;
  return source?.kind === "delegated_task" &&
    message.createdBy === "agent" &&
    message.creationSource === "server" &&
    message.id.startsWith(asks)
    ? { taskIds: source.taskIds, question: RuntimeRequestId.make(message.id.slice(asks.length)) }
    : undefined;
};

/** Whether a task's question still waits for its answer. T3 leaves an ended task's one pending. */
export const questionWaits = Effect.fn("AvalonTaskWake.questionWaits")(function* (
  question: RuntimeRequestId,
  taskIds: ReadonlyArray<NodeId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM orchestration_v2_projection_runtime_requests
    WHERE runtime_request_id = ${question} AND status = 'pending'
      AND EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents
        WHERE subagent_id IN ${sql.in(taskIds)}
          AND status NOT IN ('completed', 'failed', 'cancelled', 'interrupted'))`;
  return rows.length > 0;
});

/** How often a pass looks again for notices whose quick tries all failed. */
const SCAN_EVERY = "5 minutes";

/**
 * T3 tells a thread when tasks it delegated end (`ProviderContinuationService`) or one asks. On a
 * lead's own thread that notice becomes a `task.finished` event, so an Avalon wake-up owns the run
 * that answers it and its one reply lands in the chat the work was asked from. Keyed on T3's
 * message, so a replay or a rescan enqueues the same event.
 */
export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const queue = yield* AvalonEventQueue;

  const enqueue = Effect.fn("AvalonTaskWake.enqueue")(function* (
    message: OrchestrationV2ConversationMessage,
  ) {
    const notice = taskNotice(message);
    if (notice === undefined || message.threadId.startsWith(SHARED_THREAD_PREFIX)) return;
    const lead = yield* taskChat(message.threadId);
    if (lead === undefined) return;
    const [task] =
      notice.parentRunId !== undefined
        ? [notice]
        : yield* sql<{ parentRunId: string | null }>`SELECT run_id AS "parentRunId"
            FROM orchestration_v2_projection_subagents
            WHERE thread_id = ${message.threadId} AND subagent_id IN ${sql.in(notice.taskIds)}
            ORDER BY subagent_id LIMIT 1`;
    const parentRunId = task?.parentRunId ?? null;
    // The turn that started helpers took their findings in its own call.
    if (yield* isHelperRun(message.threadId, parentRunId)) return;
    const eventId = hashedEventId("task", message.id);
    // The woken turn is shown each task's summary, so it starts as marked as the tasks' own runs.
    const stamp = yield* finishedTasksStamp(lead.orgId, message.threadId, notice.taskIds);
    yield* stampEvent(lead.orgId, eventId, stamp);
    // The wake-up that owns the run T3 put the notice in (`wakeupOfRun`: steered into a turn's
    // run, running or since finished) has the task's text, so it carries the task's mark. A notice
    // queued as a run of its own marks the wake-up that claims that run, at the claim.
    if (stamp !== undefined && message.runId !== null) {
      const into = yield* wakeupOfRun(
        sql,
        { threadId: message.threadId, runId: message.runId },
        sql`w.org_id = ${lead.orgId} AND w.agent_id = ${lead.agentId}`,
      );
      for (const turn of into)
        yield* markOutside(
          { orgId: lead.orgId, wakeupId: turn.wakeupId },
          stamp,
          undefined,
          "wakeup",
        );
    }
    // The turn whose run handed the work out: its result answers whoever asked there.
    const asked = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}
        AND run_id = ${parentRunId}
      ORDER BY started_at, wakeup_id`;
    yield* queue
      .enqueue({
        _tag: "task.finished",
        orgId: lead.orgId,
        eventId,
        agentId: lead.agentId,
        receivedAt: message.createdAt,
        dedupeKey: message.id,
        provenance: { _tag: "system" },
        threadId: message.threadId,
        messageId: message.id,
        taskIds: notice.taskIds,
        ...(notice.question === undefined ? {} : { question: notice.question }),
        chatId: lead.chatId,
        ...(asked.length === 0 ? {} : { askedIn: asked.map((row) => row.wakeupId) }),
      })
      .pipe(
        Effect.catchTags({
          AvalonEventQueueConflict: (error) =>
            error.eventId === eventId ? Effect.void : Effect.fail(error),
          AvalonEventQueueRetiredAgent: () => Effect.void,
          AvalonEventQueueUnknownAgent: () => Effect.void,
        }),
      );
  });

  // Notices whose tries all failed: the next pass tries them again even after T3's run for
  // them has ended, which a pass looking only for live runs would skip.
  const unqueued = new Map<MessageId, OrchestrationV2ConversationMessage>();

  /**
   * One notice, tried again twice: it is keyed on T3's message, so a repeat queues nothing more.
   * One that still fails is logged and left, so it never holds back the notices after it.
   */
  const deliver = (message: OrchestrationV2ConversationMessage) =>
    enqueue(message).pipe(
      Effect.sandbox,
      Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
      Effect.tap(() => Effect.sync(() => unqueued.delete(message.id))),
      Effect.catch((cause) =>
        Effect.logWarning("Avalon couldn't queue a finished-task notice", {
          threadId: message.threadId,
          messageId: message.id,
          cause,
        }).pipe(Effect.andThen(Effect.sync(() => unqueued.set(message.id, message)))),
      ),
    );

  const passing = yield* Semaphore.make(1);
  // A notice T3 sent while this server was down, re-sent when it started, or whose quick tries
  // all failed, still waits. One pass runs at a time; one due while another runs is skipped.
  const pass = Effect.gen(function* () {
    const live = yield* sql<{ threadId: string }>`
      SELECT DISTINCT t.thread_id AS "threadId" FROM avalon_agent_threads t
      WHERE substr(t.thread_id, 1, 4) = ${STORED_ID.prefix} AND (t.ended_at IS NULL OR EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id
          AND r.status IN ${sql.in(["queued", ...ThreadManagement.ACTIVE_RUN_STATUSES])}))
      ORDER BY t.thread_id`;
    const waiting: Array<OrchestrationV2ConversationMessage> = [];
    for (const { threadId } of live) {
      // One thread that can't be read doesn't hold back the others' notices.
      const read = yield* threads
        .getThreadRecords(ThreadId.make(threadId), ["messages", "runs"])
        .pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning("Avalon couldn't read a thread for finished tasks", {
              threadId,
              cause,
            }),
          ),
          Effect.option,
        );
      if (Option.isNone(read)) continue;
      const records = read.value;
      for (const message of records.messages)
        if (taskNotice(message) !== undefined && noticeState(records, message.id)._tag === "live")
          waiting.push(message);
    }
    for (const message of unqueued.values())
      if (!waiting.some((one) => one.id === message.id)) waiting.push(message);
    if (waiting.length === 0) return;
    const queued = new Set(
      (yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
        WHERE event_id IN ${sql.in(waiting.map((message) => hashedEventId("task", message.id)))}`).map(
        (row) => row.eventId,
      ),
    );
    for (const id of unqueued.keys())
      if (queued.has(hashedEventId("task", id))) unqueued.delete(id);
    const oldest = waiting
      .filter((message) => !queued.has(hashedEventId("task", message.id)))
      .toSorted(
        (a, b) =>
          DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt) ||
          a.id.localeCompare(b.id),
      );
    for (const message of oldest) yield* deliver(message);
  });
  const scan = pass.pipe(passing.withPermitsIfAvailable(1), Effect.asVoid);

  return { enqueue, deliver, scan };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const wake = yield* make;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const watch = threads.streamDomainEvents.pipe(
      Stream.runForEach((event) =>
        event.type === "message.updated" && taskNotice(event.payload) !== undefined
          ? wake.deliver(event.payload)
          : Effect.void,
      ),
    );
    // Each notice handles its own failure; only the feed (or the scan's thread list) failing
    // follows again, and rescans what it may have missed meanwhile.
    yield* Effect.all([watch, wake.scan], { concurrency: "unbounded", discard: true }).pipe(
      Effect.sandbox,
      Effect.tapError((cause) =>
        Effect.logWarning("Avalon task notices stopped following", { cause }),
      ),
      reconnect("task notice"),
      forkParked,
    );
    // Until the server stops: a pass every SCAN_EVERY, each logging its own failure.
    yield* Effect.sleep(SCAN_EVERY).pipe(
      Effect.andThen(wake.scan),
      Effect.sandbox,
      Effect.catch((cause) =>
        Effect.logWarning("Avalon couldn't look again for finished-task notices", { cause }),
      ),
      Effect.forever,
      forkParked,
    );
  }),
);
