import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonAskId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEventId,
  AvalonMemoryItemId,
  type AvalonOrgState,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import {
  addClients,
  addTask,
  publishStarters,
  worksInTasks,
} from "../spaceEngine/tasks.testkit.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { provideDeterministicTestRuntime } from "../../../testkit/DeterministicRuntime.ts";
import { AvalonRefreshHub } from "../chat/AvalonRefreshHub.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { AvalonReplyBridge } from "../reply/AvalonReplyBridge.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import * as Retirement from "./Retirement.ts";
import * as Routines from "../triggers/routines.ts";
import { avalonStopRule } from "./groupStop.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as AvalonStop from "./AvalonStop.ts";
import { watchPausedRuns } from "./pauseWatch.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { agentId, event, harness, orgId, seed } from "./WakeupRunner.testkit.ts";

const owner = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("owner") }];

/** Starts a fake-provider run on a new thread; under `untilInterrupted` it runs until stopped. */
const launchThread = Effect.fn("AvalonStopTest.launchThread")(function* (threadId: ThreadId) {
  const launch = yield* ThreadLaunch.ThreadLaunchService;
  yield* launch.launch({
    commandId: CommandId.make(`launch:${threadId}`),
    threadId,
    projectId: ProjectId.make(`${STORED_ID.prefix}org`),
    title: "Work",
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    initialMessage: { messageId: MessageId.make(`msg:${threadId}`), text: "Work", attachments: [] },
    createdBy: "agent",
    creationSource: "server",
  });
});
/** Launches a run and lets its provider turn start, so a held interrupt (`holdInterrupt`) holds it. */
const startThread = Effect.fn("AvalonStopTest.startThread")(function* (threadId: ThreadId) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  yield* launchThread(threadId);
  yield* worker.drain();
  const run = (yield* threads.getThreadProjection(threadId)).runs.at(-1)!;
  yield* threads.dispatch({
    type: "prepared-run.release",
    commandId: CommandId.make(`release:${threadId}`),
    threadId,
    runId: run.id,
  });
  yield* worker.drain();
  yield* TestClock.adjust("1 second");
  yield* threads
    .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "provider-turn.updated" })
    .pipe(
      Stream.filter(
        ({ event }) => event.type === "provider-turn.updated" && event.payload.status === "running",
      ),
      Stream.take(1),
      Stream.runDrain,
    );
});
/** Lets a held interrupt through and the provider's end land. */
const letGo = Effect.fn("AvalonStopTest.letGo")(function* (release: Deferred.Deferred<void>) {
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  yield* Deferred.succeed(release, undefined);
  for (const _ of [1, 2]) {
    yield* worker.drain();
    yield* TestClock.adjust("1 second");
  }
  // The pause watch's read of that end runs on its own fiber.
  yield* TestClock.adjust("1 second");
});
const lastRunStatus = (threadId: ThreadId) =>
  Effect.flatMap(ThreadManagement.ThreadManagementService, (threads) =>
    threads
      .getThreadProjection(threadId)
      .pipe(Effect.map((projection) => projection.runs.at(-1)?.status)),
  );
/** T3's own worker may be the one carrying a stop, so the stored end is what says it landed. */
const runInterrupted = (threadId: ThreadId) =>
  Effect.flatMap(ThreadManagement.ThreadManagementService, (threads) =>
    threads.streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "run.updated" }).pipe(
      Stream.filter(
        ({ event }) => event.type === "run.updated" && event.payload.status === "interrupted",
      ),
      Stream.take(1),
      Stream.runDrain,
    ),
  );
const stillRunningOf = (state: AvalonOrgState) => (state.paused ? state.stillRunning : undefined);
/** A fan-out that stops nothing; what runs is written as invented projection rows. */
const quietFanOut = (): AvalonStop.AvalonStopFanOut => ({
  pause: () => Effect.void,
  resume: () => Effect.void,
});
const runRow = (
  threadId: string,
  runId: string,
  ordinal: number,
  status: string,
  requestedAt = "2026-11-09T00:00:00.000Z",
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO orchestration_v2_projection_runs
      (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
      VALUES (${runId}, ${threadId}, ${ordinal}, 'claudeAgent', ${status}, ${requestedAt}, '{}')`,
  );
const taskRow = (
  parent: string,
  taskId: string,
  child: string | null,
  payload = "{}",
  origin = "app_owned",
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO orchestration_v2_projection_subagents
      (subagent_id, thread_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
      VALUES (${taskId}, ${parent}, 'node', 'claudeAgent', ${child}, ${origin}, 'running',
        '2026-11-09T00:00:00.000Z', ${payload})`,
  );
/** A whole app-owned task record, for a fan-out that reads its parent's projection. */
const taskPayload = (taskId: string, parent: string, child: string) =>
  JSON.stringify({
    id: taskId,
    threadId: parent,
    runId: null,
    parentNodeId: "node",
    origin: "app_owned",
    createdBy: "agent",
    driver: "claudeAgent",
    providerInstanceId: "claudeAgent",
    providerThreadId: null,
    childThreadId: child,
    nativeTaskRef: null,
    prompt: "Invented task",
    title: null,
    model: null,
    status: "running",
    result: null,
    startedAt: null,
    completedAt: null,
    updatedAt: "2026-11-09T00:00:00.000Z",
  });
const acceptedStop = (commandId: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO orchestration_command_receipts
      (command_id, aggregate_kind, aggregate_id, command_type, accepted_at, result_sequence, status)
      VALUES (${commandId}, 'thread', 'invented', 'thread.stop', '2026-11-09T00:00:01.000Z', 0, 'accepted')`,
  );
/** Routines that record each pause and resume; `pauseAll` may be slowed down. */
const recordingRoutines = (
  log: Array<string>,
  beforePause: Effect.Effect<void> = Effect.void,
  resumeAll: Routines.AvalonRoutines["Service"]["resumeAll"] = () =>
    Effect.sync(() => void log.push("resume")),
) =>
  Effect.asSome(
    Routines.AvalonRoutines.pipe(
      Effect.provide(
        Layer.mock(Routines.AvalonRoutines)({
          pauseAll: () =>
            beforePause.pipe(Effect.andThen(Effect.sync(() => void log.push("pause")))),
          resumeAll,
        }),
      ),
    ),
  );

describe("AvalonStop", () => {
  it.effect(
    "stops a running wake-up and chat session, holds their events and stays paused when pressed twice",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const runner = yield* WakeupRunner.WakeupRunner;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const delegated: Array<ThreadId> = [];
          yield* stop.attach(
            yield* AvalonStop.makeFanOut(Option.none()).pipe(
              Effect.provideService(ThreadManagement.ThreadManagementService, {
                ...threads,
                stopDelegatedTasks: (input) =>
                  Effect.sync(() => delegated.push(input.threadId)).pipe(
                    Effect.andThen(threads.stopDelegatedTasks(input)),
                  ),
              }),
            ),
          );

          yield* queue.enqueue(event("work"));
          const wakeup = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds");
          yield* Deferred.await(entered);
          const [running] = yield* sql<{
            wakeupId: string;
            threadId: string;
          }>`SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
          const leadThread = ThreadId.make(running!.threadId);

          const dreamThread = ThreadId.make(`${STORED_ID.dream}dream-stop-test:extract`);
          yield* launchThread(dreamThread);
          yield* sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, material_from, material_until, started_at, thread_id)
            VALUES (${orgId}, '2026-11-08', 'dream-stop-test', 0, 'running', 'dream/2026-11-08', 0, 0, 0, ${dreamThread})`;
          // A chat's session is a thread too, stopped with the lead's; one already ended is left.
          const localThread = ThreadId.make("avalon-chat:session");
          yield* launchThread(localThread);
          yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
            VALUES (${localThread}, ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', NULL),
              ('avalon-chat:ended', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z')`;
          yield* worker.drain();
          const live = lastRunStatus;
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* live(dreamThread));
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* live(localThread));

          yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, last_seq, created_at)
            VALUES (${orgId}, 'pause-room', 'team_group', 0, '2026-11-09T00:00:00.000Z')`;
          yield* sql`UPDATE avalon_agent_threads SET chat_id = 'pause-room' WHERE thread_id = ${localThread}`;
          yield* sql`INSERT INTO avalon_session_seen (org_id, agent_id, thread_id, chat_id, wakeup_id,
            provider_thread_id, native_session_id, snapshot_json)
            VALUES (${orgId}, ${agentId}, ${leadThread}, 'owner-chat', ${running!.wakeupId}, 'owner', 'native-owner', '{}'),
              (${orgId}, ${agentId}, ${localThread}, 'pause-room', ${running!.wakeupId}, 'room', 'native-room', '{"audience":"stamp"}')`;
          const paused = yield* stop.pause(owner, { orgId, reason: "Testing" });
          assert.include(paused, { paused: true, pausedBy: owner[0]!.personId, reason: "Testing" });
          // Asked to stop, not ended yet: the press's answer still names the lead.
          assert.include(stillRunningOf(paused)?.agents ?? [], agentId);
          assert.isEmpty(yield* sql`SELECT * FROM avalon_session_seen WHERE org_id = ${orgId}`);
          yield* worker.drain();
          yield* Fiber.join(wakeup);

          assert.strictEqual(yield* live(leadThread), "interrupted");
          assert.strictEqual(yield* live(dreamThread), "interrupted");
          assert.strictEqual(yield* live(localThread), "interrupted");
          assert.sameMembers(delegated, [leadThread, dreamThread, localThread]);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
            [{ status: "released" }],
          );
          const now = yield* Clock.currentTimeMillis;
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, not_before FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
            [{ state: "queued", attempts: 0, not_before: now + AvalonStop.PAUSE_POLL_INTERVAL_MS }],
          );

          const again = yield* stop.pause(owner, { orgId });
          assert.notProperty(again, "stillRunning");
          assert.deepStrictEqual<unknown>(
            { ...again, stillRunning: stillRunningOf(paused) },
            paused,
          );
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
            [{ body: AvalonStop.PAUSED_NOTICE }],
          );

          yield* queue.enqueue(event("held"));
          yield* TestClock.adjust("2 minutes");
          yield* runner.runOnce(orgId, agentId);
          assert.lengthOf(
            yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
            1,
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
            [{ state: "queued" }, { state: "queued" }],
          );

          // Resume still recognizes and updates a pause notice saved with the previous wording.
          yield* sql`UPDATE avalon_messages
            SET body = 'Avalon Flow is paused. Nothing runs until you resume.'
            WHERE org_id = ${orgId} AND author_kind = 'system'`;
          yield* stop.resume(owner, { orgId });
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
            [{ body: "Avalon Flow resumed." }],
          );
        }).pipe(Effect.provide(harness({ entered, untilInterrupted: true })));
      }).pipe(provideDeterministicTestRuntime),
  );

  // QA: Stop pressed twice answered true both times, so a client couldn't tell it was done.
  it.effect.each([
    ["an owner's stop answers true once, then says who stopped it only when it ends", "stop"],
    ["a member stops their own turn in their direct chat, but nobody else can", "member"],
    ["a card stop force-stops the run after the interrupt is ignored for 30 seconds", "card"],
    ["a reply that completes before the interrupt takes effect is not called stopped", "complete"],
    ["a stopped run posts once when its reply wind-down fails", "wind-down"],
    ["a run that fails after Stop posts once and consumes the request", "provider-failed"],
  ] as const)("%s", ([, mode]) =>
    Effect.gen(function* () {
      const entered = yield* Queue.unbounded<ThreadId>();
      const finish = yield* Deferred.make<void>();
      const interrupt = yield* Deferred.make<void>();
      const cardWaitStarted = yield* Deferred.make<void>();
      const asked = mode === "card";
      const finishesNaturally = mode === "complete" || mode === "provider-failed";
      // Whatever a failure would set off: a trouble's notice, or a line in the chat.
      const failures: Array<string> = [];
      const care = Layer.succeed(
        AvalonHostCare,
        AvalonHostCare.of({
          host: true,
          clean: () => Effect.die("not cleaned here"),
          spaceFailed: () => Effect.succeed(false),
          storageFailed: () => Effect.void,
          storageRecovered: () => Effect.void,
          devFullDisk: Effect.void,
          failed: (input) => Effect.sync(() => (failures.push(`notice ${input.cause}`), true)),
          succeeded: () => Effect.void,
          troubleOpen: () => Effect.succeed(false),
          causeFor: () => Effect.undefined,
          refresh: () => Effect.void,
          checkBackup: () => Effect.void,
          postOfflineNotice: () => Effect.die("no startup pass here"),
          status: () => Effect.die("not read here"),
          statusList: () => Effect.die("not read here"),
          restartHandled: () => Effect.die("not used here"),
          freeSpace: () => Effect.die("not tapped here"),
          backUpNow: () => Effect.die("not tapped here"),
          retry: () => Effect.die("not tapped here"),
        }),
      );
      const bridge = Layer.mock(AvalonReplyBridge)({
        lane: () =>
          Effect.succeedSome({
            chatId: AvalonChatId.make("owner-chat"),
            mode: "reply" as const,
            owed: true,
            voice: "text",
            leadName: "Lead",
          }),
        preparing: () => Effect.void,
        begin: () => Effect.void,
        complete: () =>
          mode === "wind-down" ? Effect.die("fixture reply wind-down failed") : Effect.void,
        end: () => Effect.void,
        failed: (input) => Effect.sync(() => void failures.push(`line ${input.outcome}`)),
      });
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const stop = yield* AvalonStop.AvalonStop;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const forceStops: Array<string> = [];
        const fanOut = yield* AvalonStop.makeFanOut(Option.none()).pipe(
          Effect.provideService(
            ThreadManagement.ThreadManagementService,
            asked
              ? {
                  ...threads,
                  waitForThread: (input) =>
                    Deferred.succeed(cardWaitStarted, undefined).pipe(
                      Effect.andThen(threads.waitForThread(input)),
                    ),
                  stopDelegatedTasks: (input) =>
                    Effect.sync(() => void forceStops.push("tasks")).pipe(
                      Effect.andThen(threads.stopDelegatedTasks(input)),
                    ),
                  forceStopThread: (input) =>
                    Effect.sync(() => void forceStops.push("agent")).pipe(
                      Effect.andThen(threads.forceStopThread(input)),
                    ),
                }
              : threads,
          ),
        );
        yield* stop.attach(fanOut);
        const memberId = AvalonPersonId.make("invented-member");
        const peerId = AvalonPersonId.make("invented-peer");
        const member = [{ _tag: "person" as const, orgId, personId: memberId }];
        if (mode === "member") {
          const chatId = AvalonChatId.make("owner-chat");
          const createdAt = DateTime.formatIso(yield* DateTime.now);
          // A turn's starter stops it only outside groups; in a group the group's rule decides.
          yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = 'member-direct'
            WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          for (const [id, name] of [
            [memberId, "Invented Member"],
            [peerId, "Invented Peer"],
          ] as const) {
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
              VALUES (${id}, ${orgId}, ${id}, ${name}, ${createdAt})`;
            yield* scopesNamed(orgId);
            yield* sql`INSERT INTO avalon_chat_members
              (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
              VALUES (${id}, ${orgId}, ${chatId}, 'person', ${id}, 'member', ${createdAt})`;
          }
          const messageId = AvalonMessageId.make("invented-ask");
          yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${messageId}, ${orgId}, ${chatId}, 1, 'human', ${memberId}, ${memberId},
              'member', 'text', 'Check this.', '[]', 'posted', ${createdAt})`;
          yield* queue.enqueue({
            ...event("work"),
            _tag: "chat.message",
            provenance: {
              _tag: "human",
              personId: memberId,
              memberId: AvalonMemberId.make(memberId),
            },
            chatId,
            messageId,
          });
        } else {
          yield* queue.enqueue(event("work"));
          yield* queue.enqueue(event("more-work"));
        }
        const run = yield* runner.runOnce(orgId, agentId).pipe(Effect.exit, Effect.forkChild);
        yield* TestClock.adjust("20 seconds");
        const threadId = yield* Queue.take(entered);
        yield* threads
          .streamStoredEventsFrom({
            threadId,
            afterSequence: 0,
            eventType: "provider-turn.updated",
          })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
          );
        const [running] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY wakeup_id`;
        const input = { orgId, wakeupId: running!.wakeupId };
        if (asked) {
          const taskId = NodeId.make("earlier-task");
          const earlierRun = RunId.make("earlier-run");
          const now = yield* DateTime.now;
          const run = (yield* threads.getThreadProjection(threadId)).runs[0]!;
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              {
                id: EventId.make("earlier-task-completed"),
                type: "subagent.updated",
                threadId,
                runId: earlierRun,
                nodeId: taskId,
                occurredAt: now,
                payload: {
                  id: taskId,
                  threadId,
                  runId: earlierRun,
                  parentNodeId: NodeId.make("earlier-node"),
                  origin: "app_owned",
                  createdBy: "agent",
                  driver: ProviderDriverKind.make("claudeAgent"),
                  providerInstanceId: run.providerInstanceId,
                  providerThreadId: null,
                  childThreadId: null,
                  nativeTaskRef: null,
                  prompt: "Earlier work",
                  title: null,
                  model: null,
                  status: "completed",
                  result: "Done.",
                  startedAt: null,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          yield* stop.stopAsked(orgId, input.wakeupId, owner[0]!.personId);
          yield* stop.stopAsked(orgId, input.wakeupId, owner[0]!.personId);
          yield* Deferred.await(cardWaitStarted);
          yield* TestClock.adjust("29 seconds");
          assert.deepStrictEqual(forceStops, []);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId}`,
            [{ status: "running" }],
          );
          yield* TestClock.adjust("1 second");
          assert.deepStrictEqual(forceStops, ["tasks", "agent"]);
          yield* Deferred.succeed(interrupt, undefined);
        } else {
          if (mode === "member") {
            assert.propertyVal(
              yield* stop
                .interrupt([{ _tag: "person", orgId, personId: peerId }], input)
                .pipe(Effect.flip),
              "reason",
              "not_allowed",
            );
            assert.propertyVal(
              yield* stop.pause(member, { orgId }).pipe(Effect.flip),
              "reason",
              "not_allowed",
            );
            yield* sql`UPDATE avalon_chat_members SET left_at = ${DateTime.formatIso(yield* DateTime.now)}
              WHERE org_id = ${orgId} AND person_id = ${memberId}`;
            assert.propertyVal(
              yield* stop.interrupt(member, input).pipe(Effect.flip),
              "reason",
              "not_allowed",
            );
            yield* sql`UPDATE avalon_chat_members SET left_at = NULL WHERE org_id = ${orgId} AND person_id = ${memberId}`;
          }
          const stopping = mode === "member" ? member : owner;
          assert.deepStrictEqual(yield* stop.interrupt(stopping, input), { interrupted: true });
          assert.deepStrictEqual(yield* stop.interrupt(stopping, input), { interrupted: false });
          if (mode === "stop") {
            const other = AvalonPersonId.make("co-owner");
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
              VALUES (${other}, ${orgId}, 'other', 'Other Owner', ${DateTime.formatIso(yield* DateTime.now)}, 'co_owner')`;
            yield* scopesNamed(orgId);
            assert.deepStrictEqual(
              yield* stop.interrupt([{ _tag: "person", orgId, personId: other }], input),
              { interrupted: false },
            );
            assert.deepStrictEqual(
              yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
              [{ status: "running" }],
            );
            assert.deepStrictEqual(
              yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
              [],
            );
          }
          yield* Deferred.succeed(finish, undefined);
          if (finishesNaturally)
            yield* threads
              .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "run.updated" })
              .pipe(
                Stream.filter(
                  ({ event }) =>
                    event.type === "run.updated" &&
                    event.payload.status === (mode === "complete" ? "completed" : "failed"),
                ),
                Stream.take(1),
                Stream.runDrain,
              );
          if (mode !== "complete") yield* Deferred.succeed(interrupt, undefined);
        }
        if (mode === "complete") {
          assert.strictEqual((yield* Fiber.join(run))._tag, "Success");
          assert.strictEqual(yield* lastRunStatus(threadId), "completed");
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
            [],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
            [{ status: "completed" }],
          );
          yield* Deferred.succeed(interrupt, undefined);
          yield* worker.drain();
          assert.isEmpty(
            yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
            AND json_type(json, '$._stopRequest') IS NOT NULL ORDER BY event_id`,
          );
          return;
        }
        yield* worker.drain();
        assert.strictEqual(
          (yield* Fiber.join(run))._tag,
          mode === "wind-down" ? "Failure" : "Success",
        );
        if (mode === "wind-down") assert.strictEqual(yield* lastRunStatus(threadId), "interrupted");
        if (mode === "provider-failed")
          assert.strictEqual(yield* lastRunStatus(threadId), "failed");
        if (mode === "stop") yield* TestClock.adjust("15 seconds");
        assert.deepStrictEqual(yield* stop.interrupt(owner, input), { interrupted: false });
        // The chat says who stopped it, once.
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          [{ status: mode === "wind-down" ? "failed" : "interrupted" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id, body FROM avalon_messages WHERE org_id = ${orgId} AND author_kind = 'system' ORDER BY seq`,
          [
            {
              chat_id: "owner-chat",
              body: mode === "member" ? "Invented Member stopped Lead." : "Owner stopped Lead.",
            },
          ],
        );
        assert.isEmpty(
          yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
          AND json_type(json, '$._stopRequest') IS NOT NULL ORDER BY event_id`,
        );
        // Its batch is over: not split to run alone, no try spent, nothing held for a trouble.
        if (mode === "member") return;
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, attempts, json_extract(json, '$._retryAlone') AS alone,
            held_by, json_extract(json, '$._personStopped') AS stopped FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            {
              event_id: "more-work",
              state: "done",
              attempts: 0,
              alone: null,
              held_by: null,
              stopped: 1,
            },
            {
              event_id: "work",
              state: "done",
              attempts: 0,
              alone: null,
              held_by: null,
              stopped: 1,
            },
          ],
        );
        assert.deepStrictEqual(failures, []);
      }).pipe(
        Effect.provide(
          harness({
            untilInterrupted: !finishesNaturally,
            ...(finishesNaturally ? { holdRunning: finish } : {}),
            failed: mode === "provider-failed",
            holdInterrupt: interrupt,
            onTurn: ({ threadId }) => Queue.offer(entered, threadId).pipe(Effect.asVoid),
          }).pipe(Layer.provide(Layer.mergeAll(care, bridge))),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("startup posts a missed stopped line exactly once at the run's recorded end", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const input = { orgId, wakeupId: AvalonWakeupId.make("wake-before-restart") };
      const threadId = ThreadId.make("thread-before-restart");
      yield* queue.enqueue(event("work"));
      const claim = yield* Effect.scoped(
        queue.claim({ ...input, agentId, model: "test-model" }),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("20 seconds");
      assert.lengthOf(yield* Fiber.join(claim), 1);
      yield* launchThread(threadId);
      yield* threads
        .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "provider-turn.updated" })
        .pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      const run = (yield* threads.getThreadProjection(threadId)).runs[0]!;
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId}, run_id = ${run.id}
        WHERE org_id = ${orgId} AND wakeup_id = ${input.wakeupId}`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          assert.deepStrictEqual(yield* stop.interrupt(owner, input), { interrupted: true });
        }),
      );
      yield* worker.drain();
      const [ended] = (yield* threads.getThreadProjection(threadId)).runs;
      assert.strictEqual(ended?.status, "interrupted");
      const notices = sql`SELECT seq, author_kind AS "author", body, created_at AS "at"
        FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`;
      assert.deepStrictEqual(yield* notices, []);
      yield* TestClock.adjust("1 minute");
      yield* Effect.scoped(stop.attach(yield* AvalonStop.makeFanOut(Option.none())));
      yield* Effect.scoped(stop.attach(yield* AvalonStop.makeFanOut(Option.none())));
      assert.deepStrictEqual(yield* notices, [
        {
          seq: 1,
          author: "system",
          body: "Owner stopped Lead.",
          at: DateTime.formatIso(ended!.completedAt!),
        },
      ]);
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("a stop on a turn a trouble holds drops it and says so once", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const stop = yield* AvalonStop.AvalonStop;
      yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
      yield* queue.enqueue(event("held"));
      yield* queue.enqueue(event("other"));
      const wakeupId = AvalonWakeupId.make("wake-held");
      const claim = yield* Effect.scoped(
        queue.claim({ orgId, agentId, wakeupId, model: "test-model" }),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("20 seconds");
      yield* Fiber.join(claim);
      // Its start failed for a cause Avalon waits out: the batch waits, held by that trouble.
      const holdUntil = (yield* Clock.currentTimeMillis) + 3_600_000;
      yield* queue.finish({ orgId, wakeupId, status: "failed", holdUntil });
      yield* sql`UPDATE avalon_events SET held_by = 'trouble-1' WHERE org_id = ${orgId}`;
      const input = { orgId, wakeupId };
      assert.deepStrictEqual(yield* stop.interrupt(owner, input), { interrupted: true });
      assert.deepStrictEqual(yield* stop.interrupt(owner, input), { interrupted: false });
      assert.deepStrictEqual(
        yield* sql`SELECT event_id, state, held_by FROM avalon_events WHERE org_id = ${orgId}
          ORDER BY event_id`,
        [
          { event_id: "held", state: "done", held_by: null },
          { event_id: "other", state: "done", held_by: null },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT chat_id, body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
        [{ chat_id: "owner-chat", body: "Owner stopped Lead." }],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a stopped turn of a batch split to run alone ends only that one", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue(event("first"));
      yield* queue.enqueue(event("second"));
      const claimAs = (id: string) =>
        Effect.gen(function* () {
          const wakeupId = AvalonWakeupId.make(id);
          const claim = yield* Effect.scoped(
            queue.claim({ orgId, agentId, wakeupId, model: "test-model" }),
          ).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds");
          return { wakeupId, claimed: (yield* Fiber.join(claim)).map((one) => one.eventId) };
        });
      const batch = yield* claimAs("wake-batch");
      assert.deepStrictEqual(batch.claimed, ["first", "second"]);
      // A silent batch failure: each event runs again on its own.
      yield* queue.finish({ orgId, wakeupId: batch.wakeupId, status: "failed" });
      const alone = yield* claimAs("wake-alone");
      assert.strictEqual(alone.claimed.length, 1);
      yield* queue.finish({ orgId, wakeupId: alone.wakeupId, status: "interrupted" });
      assert.deepStrictEqual(
        yield* sql`SELECT state, json_extract(json, '$._retryAlone') AS alone, attempts
          FROM avalon_events WHERE org_id = ${orgId} ORDER BY state`,
        [
          { state: "done", alone: 1, attempts: 0 },
          { state: "queued", alone: 1, attempts: 0 },
        ],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["stop", "pause", "retirement"] as const)(
    "%s reaches the right running wake-ups of the same agent",
    (action) =>
      Effect.gen(function* () {
        const entered = yield* Queue.unbounded<ThreadId>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* AvalonIdentity;
          const runner = yield* WakeupRunner.WakeupRunner;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const startedAt = yield* Clock.currentTimeMillis;
          const createdAt = DateTime.formatIso(DateTime.makeUnsafe(startedAt));

          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          // Two turns on different threads and direct chats.
          const [first, second] = yield* Effect.forEach(["one", "two"], (key) =>
            Effect.gen(function* () {
              const threadId = ThreadId.make(`private-${key}`);
              const wakeupId = AvalonWakeupId.make(`wake-${key}`);
              const chatId = AvalonChatId.make(`chat-${key}`);
              const personId = AvalonPersonId.make(`person-${key}`);
              const eventId = `event-${key}`;
              const messageId = `message-${key}`;
              yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
                VALUES (${personId}, ${orgId}, ${personId}, ${personId}, ${createdAt})`;
              yield* scopesNamed(orgId);
              yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
                VALUES (${chatId}, ${orgId}, 'direct', ${`${personId}:${agentId}`}, 1, ${createdAt})`;
              yield* sql`INSERT INTO avalon_chat_members
                (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
                VALUES (${personId}, ${orgId}, ${chatId}, 'person', ${personId}, 'member', ${createdAt})`;
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
                VALUES (${messageId}, ${orgId}, ${chatId}, 1, 'human', ${personId}, ${personId}, 'member',
                  'text', 'Invented ask.', '[]', 'posted', ${createdAt})`;
              yield* identity.registerAgentThread({ orgId, agentId, chatId, threadId });
              yield* launchThread(threadId);
              assert.strictEqual(yield* Queue.take(entered), threadId);
              const runId = (yield* threads.getThreadProjection(threadId)).runs[0]!.id;
              yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at,
                status, event_ids, thread_id, run_id, reply_chat_id)
                VALUES (${orgId}, ${agentId}, ${wakeupId}, 'fixture', ${startedAt}, 'running',
                  json_array(${eventId}), ${threadId}, ${runId}, ${chatId})`;
              yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json,
                state, wakeup_id, received_at, queued_at)
                VALUES (${orgId}, ${agentId}, ${eventId}, 'chat.message', 'P2',
                  json_object('chatId', ${chatId}, 'messageId', ${messageId}), 'claimed',
                  ${wakeupId}, ${startedAt}, ${startedAt})`;
              return { threadId, wakeupId, personId };
            }),
          );
          assert.isDefined(first);
          assert.isDefined(second);
          if (action === "stop") {
            const member = (personId: AvalonPersonId) => [
              { _tag: "person" as const, orgId, personId },
            ];
            const request = { orgId, wakeupId: second!.wakeupId };
            const refused = yield* stop
              .interrupt(member(first!.personId), request)
              .pipe(Effect.flip);
            assert.propertyVal(refused, "reason", "not_allowed");
            assert.deepStrictEqual(yield* stop.interrupt(member(second!.personId), request), {
              interrupted: true,
            });
            yield* worker.drain();
            assert.strictEqual(yield* lastRunStatus(second!.threadId), "interrupted");
            assert.strictEqual(yield* lastRunStatus(first!.threadId), "running");
            assert.deepStrictEqual(
              yield* stop.interrupt(owner, { orgId, wakeupId: first!.wakeupId }),
              { interrupted: true },
            );
          } else if (action === "pause") {
            yield* stop.pause(owner, { orgId });
          } else {
            yield* sql`UPDATE avalon_agents SET retired_at = ${createdAt}
              WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
            const repo = yield* AvalonChatRepository;
            const retired = yield* Retirement.retire(
              { orgId, agentId, retiredAt: createdAt, now: startedAt },
              {
                dismissArrival: () => Effect.void,
                closeReplaced: () => Effect.void,
                notice: (input) =>
                  repo
                    .insertMessage({
                      ...input,
                      audience: "chat",
                      author: { _tag: "system" },
                      kind: "text",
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
                    })
                    .pipe(Effect.map((message) => ({ message, waiting: null }))),
              },
            );
            assert.sameMembers(retired.turns, [first!.wakeupId, second!.wakeupId]);
            yield* stop.abortTurns(orgId, retired.turns);
            yield* runner.runOnce(orgId, agentId);
            assert.lengthOf(
              yield* sql`SELECT wakeup_id FROM avalon_wakeups WHERE aborted_at IS NOT NULL`,
              2,
            );
          }
          yield* worker.drain();
          for (const slot of [first!, second!]) {
            yield* runInterrupted(slot.threadId);
            assert.strictEqual(yield* lastRunStatus(slot.threadId), "interrupted");
          }
        }).pipe(
          Effect.provide(
            harness({
              untilInterrupted: true,
              onTurn: ({ threadId }) => Queue.offer(entered, threadId).pipe(Effect.asVoid),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("stops two leads' running wake-ups at once and starts none until resume", () =>
    Effect.gen(function* () {
      const enteredThreads = yield* Queue.unbounded<ThreadId>();
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const stop = yield* AvalonStop.AvalonStop;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
        const otherLead = AvalonAgentId.make("lead-z");
        yield* queue.enqueue(event("work"));
        yield* queue.enqueue({ ...event("other-work"), agentId: otherLead });
        const first = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
        const second = yield* runner.runOnce(orgId, otherLead).pipe(Effect.forkChild);
        yield* TestClock.adjust("20 seconds");
        const threads = [yield* Queue.take(enteredThreads), yield* Queue.take(enteredThreads)];
        assert.deepStrictEqual(
          yield* sql`SELECT agent_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY agent_id`,
          [{ agent_id: "lead" }, { agent_id: "lead-z" }],
        );

        const paused = yield* stop.pause(owner, { orgId });
        assert.isTrue(paused.paused);
        yield* worker.drain();
        yield* Fiber.join(first);
        yield* Fiber.join(second);
        for (const threadId of threads)
          assert.strictEqual(yield* lastRunStatus(threadId), "interrupted");
        assert.deepStrictEqual(
          yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          [{ status: "released" }, { status: "released" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { state: "queued", attempts: 0 },
            { state: "queued", attempts: 0 },
          ],
        );

        yield* queue.enqueue(event("held"));
        yield* TestClock.adjust("2 minutes");
        yield* runner.runOnce(orgId, agentId);
        yield* runner.runOnce(orgId, otherLead);
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
          2,
        );
        const resumed = yield* stop.resume(owner, { orgId });
        assert.isFalse(resumed.paused);
      }).pipe(
        Effect.provide(
          harness({
            untilInterrupted: true,
            onTurn: ({ threadId }) => Queue.offer(enteredThreads, threadId).pipe(Effect.asVoid),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["owner-only", "shared during pause", "shared with co-owner"] as const)(
    "resume preserves people’s old events without waking agents and shows only what belongs in a %s chat",
    (audience) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const stop = yield* AvalonStop.AvalonStop;
        // A retired lead's old chat gets no pause or resume notices.
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at) VALUES ('old-lead', 'org', 'Old', 'lead', 'owner', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at) VALUES ('old-chat', 'org', 'team_group', 0, '1970-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id) VALUES ('old-lead', 'org', 'Old', 0, '{}', '[]', 'old-chat')`;
        // Each press moves the revision open screens follow, through the real hub.
        const hub = yield* AvalonRefreshHub;
        yield* sql`INSERT INTO avalon_chat_members
        (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('owner-member', ${orgId}, 'owner-chat', 'person', 'owner', 'owner', '2026-11-08T00:00:00.000Z')`;
        const shareWith = Effect.fnUntraced(function* (access: "member" | "co_owner") {
          yield* sql`INSERT INTO avalon_people
          (person_id, org_id, handle, display_name, access, created_at)
          VALUES ('other-reader', ${orgId}, 'other-reader', 'Other reader', ${access}, '2026-11-08T00:00:00.000Z')`;
          yield* scopesNamed(orgId);
          yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('other-member', ${orgId}, 'owner-chat', 'person', 'other-reader', 'member', '2026-11-08T00:00:00.000Z')`;
        });
        if (audience === "shared with co-owner") yield* shareWith("co_owner");
        const paused = yield* stop.pause(owner, { orgId });
        const stopLine = yield* sql<{ id: string; body: string }>`
        SELECT message_id AS id, body FROM avalon_messages WHERE org_id = ${orgId}
          AND author_kind = 'system' ORDER BY seq`;
        assert.lengthOf(stopLine, 1);
        assert.strictEqual(stopLine[0]!.body, AvalonStop.PAUSED_NOTICE);
        yield* stop.pause(owner, { orgId });
        // Each press reads what still runs again, so every screen hears it, a repeat too.
        assert.strictEqual(hub.stopRevision(orgId), 2);
        assert.isTrue(yield* stop.isPaused(orgId));
        const directChat = AvalonChatId.make("direct");
        const groupChat = AvalonChatId.make("renewals");
        const meera = AvalonPersonId.make("meera");
        const createdAt = "2026-11-08T00:00:00.000Z";
        yield* sql`UPDATE avalon_chats SET title = 'Chief of staff' WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
        VALUES (${directChat}, ${orgId}, 'direct', NULL, 'meera:lead', 1, ${createdAt}),
          (${groupChat}, ${orgId}, 'project_group', 'Renewals', NULL, 1, ${createdAt})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES (${meera}, ${orgId}, 'meera', 'Requester', ${createdAt})`;
        yield* scopesNamed(orgId);
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('direct-lead', ${orgId}, ${directChat}, 'agent', ${agentId}, 'member', ${createdAt})`;
        for (const [id, chatId] of [
          ["old-direct", directChat],
          ["old-group", groupChat],
        ] as const) {
          const memberId = AvalonMemberId.make(`member-${id}`);
          const messageId = AvalonMessageId.make(`message-${id}`);
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${memberId}, ${orgId}, ${chatId}, 'person', ${meera}, 'member', ${createdAt})`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${messageId}, ${orgId}, ${chatId}, 1, 'human', ${meera}, ${memberId}, 'member',
            'text', 'Can you check the renewal?', '[]', 'posted', ${createdAt})`;
          yield* queue.enqueue({
            ...event(id),
            _tag: "chat.message",
            provenance: { _tag: "human", personId: meera, memberId },
            chatId,
            messageId,
          });
        }
        yield* queue.enqueue({
          ...event("old-tap"),
          _tag: "widget.action",
          provenance: {
            _tag: "human",
            personId: meera,
            memberId: AvalonMemberId.make("member-old-group"),
          },
          chatId: groupChat,
          messageId: AvalonMessageId.make("message-old-group"),
          actionId: "choice",
        });
        yield* queue.enqueue({
          ...event("old-ask-outcome"),
          _tag: "deferral.due",
          provenance: { _tag: "system" },
          chatId: directChat,
          subject: { type: "ask", askId: AvalonAskId.make("mail-outcome"), ending: "answered" },
          lateByMs: 0,
        });
        yield* queue.enqueue({
          ...event("old-finished-task"),
          _tag: "task.finished",
          threadId: ThreadId.make("delegated-thread"),
          messageId: MessageId.make("task-result"),
          taskIds: [NodeId.make("delegated-task")],
          chatId: directChat,
        });
        for (const asked of [true, false]) {
          const id = asked ? "old-asked-review" : "old-watch";
          yield* queue.enqueue({
            ...event(id),
            _tag: "github",
            deliveryId: id,
            eventName: "pull_request",
            repo: "example/sample",
            summary: "Review",
            ...(asked ? { askedBy: meera } : {}),
          });
        }
        for (const subject of [
          { type: "reminder", itemId: AvalonMemoryItemId.make("reminder") },
          { type: "followup", itemId: AvalonMemoryItemId.make("follow-up"), person: meera },
        ] as const) {
          yield* queue.enqueue({
            ...event(`old-${subject.type}`),
            _tag: "deferral.due",
            subject,
            lateByMs: 0,
          });
        }
        for (let n = 0; n < 10; n++)
          yield* queue.enqueue({
            ...event(`routine-${n}`),
            receivedAt: DateTime.makeUnsafe("2026-11-08T00:01:00.000Z"),
          });
        if (audience === "shared during pause") yield* shareWith("member");
        yield* TestClock.adjust("25 hours");
        yield* queue.enqueue(event("fresh"));

        const resumed = yield* stop.resume(owner, { orgId });
        assert.deepStrictEqual(resumed, {
          orgId,
          paused: false,
          pausedAt: null,
          pausedBy: null,
          reason: null,
        });
        assert.deepStrictEqual(yield* stop.resume(owner, { orgId }), resumed);
        assert.strictEqual(hub.stopRevision(orgId), 3);
        assert.isFalse(yield* stop.isPaused(orgId));
        assert.deepStrictEqual(
          yield* sql`SELECT message_id AS id, body FROM avalon_messages
          WHERE org_id = ${orgId} AND author_kind = 'system' ORDER BY seq`,
          [
            {
              id: stopLine[0]!.id,
              body:
                audience === "owner-only"
                  ? [
                      "Avalon Flow resumed. 11 queued events expired.",
                      ...Array.from({ length: 10 }, () => "Chief of staff (from Avalon Flow)"),
                      "and 1 more",
                    ].join("\n")
                  : "Avalon Flow resumed. 11 queued events expired.",
            },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId} AND state = 'queued' ORDER BY event_id`,
          [
            "fresh",
            "old-ask-outcome",
            "old-asked-review",
            "old-direct",
            "old-finished-task",
            "old-followup",
            "old-group",
            "old-reminder",
            "old-tap",
          ].map((event_id) => ({ event_id })),
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id FROM avalon_events WHERE org_id = ${orgId} AND state = 'expired' ORDER BY event_id`,
          ["old-watch", ...Array.from({ length: 10 }, (_, n) => `routine-${n}`)].map(
            (event_id) => ({
              event_id,
            }),
          ),
        );
        const claim = yield* Effect.scoped(
          queue.claim({
            orgId,
            agentId,
            wakeupId: AvalonWakeupId.make("after-resume"),
            model: "test-model",
          }),
        ).pipe(Effect.forkChild);
        yield* TestClock.adjust("20 seconds");
        assert.include(
          (yield* Fiber.join(claim)).map((one) => one.eventId),
          AvalonEventId.make("old-direct"),
        );
        assert.isTrue(paused.paused);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
  it.effect(
    "a pause that lands while the runner launches interrupts the new run and returns its events",
    () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<AvalonStop.AvalonStop["Service"]>();
        // Pausing inside the wake-up, with no fan-out attached, leaves only the post-launch recheck.
        const prepare = () =>
          Deferred.await(ready).pipe(
            Effect.flatMap((stop) => stop.pause(owner, { orgId })),
            Effect.orDie,
            Effect.as({
              head: "abc",
              indexAsOf: DateTime.makeUnsafe("2026-11-08T00:00:00.000Z"),
              read: "/private/tmp",
            }),
          );
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const runner = yield* WakeupRunner.WakeupRunner;
          yield* Deferred.succeed(ready, yield* AvalonStop.AvalonStop);
          yield* queue.enqueue(event("work"));
          const wakeup = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds");
          // The recheck's interrupt is what ends the turn; assert it before waiting on the run.
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          const [launched] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
            FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
          assert.strictEqual(
            yield* lastRunStatus(ThreadId.make(launched!.threadId)),
            "interrupted",
          );
          yield* Fiber.join(wakeup);
          const [row] = yield* sql<{
            status: string;
            threadId: string;
          }>`SELECT status, thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
          assert.strictEqual(row!.status, "released");
          assert.strictEqual(yield* lastRunStatus(ThreadId.make(row!.threadId)), "interrupted");
          const now = yield* Clock.currentTimeMillis;
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, not_before FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
            [{ state: "queued", attempts: 0, not_before: now + AvalonStop.PAUSE_POLL_INTERVAL_MS }],
          );
        }).pipe(Effect.provide(harness({ untilInterrupted: true, prepare })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a thread that cannot be stopped still lets the others and routines pause", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const log: Array<string> = [];
      const broken = ThreadId.make("broken-lead-thread");
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(yield* recordingRoutines(log)).pipe(
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            getThreadProjection: (threadId) =>
              threadId === broken
                ? Effect.die("unreadable projection")
                : threads.getThreadProjection(threadId),
          }),
        ),
      );
      yield* sql`UPDATE avalon_leads SET thread_id = ${broken} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.include(failure, { _tag: "AvalonChatError", reason: "unavailable" });
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [agentId],
        other: false,
      });
      assert.deepStrictEqual(log, ["pause"]);
      assert.isTrue(yield* stop.isPaused(orgId));
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("a pause that leaves work running names exactly the agents still running", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      // An ended session that would fail is not asked to stop, so it is not named.
      const broken = new Set([
        "avalon-chat:stuck",
        `${STORED_ID.dream}stuck:extract`,
        "avalon-chat:stuck-but-ended",
      ]);
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(yield* recordingRoutines([])).pipe(
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            getThreadProjection: (threadId) =>
              broken.has(threadId)
                ? Effect.die("unreadable projection")
                : threads.getThreadProjection(threadId),
          }),
        ),
      );
      for (const id of ["helper", "quiet"])
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${id}, ${orgId}, ${id}, 'lead', 'owner', '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:stuck', ${orgId}, 'helper', '2026-11-09T00:00:00.000Z', NULL),
          ('avalon-chat:fine', ${orgId}, 'quiet', '2026-11-09T00:00:00.000Z', NULL),
          ('avalon-chat:stuck-but-ended', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, material_from, material_until, started_at, thread_id)
        VALUES (${orgId}, '2026-11-08', 'stuck', 0, 'running', 'dream/2026-11-08', 0, 0, 0, ${`${STORED_ID.dream}stuck:extract`})`;
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.include(failure, { _tag: "AvalonChatError", reason: "unavailable" });
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [AvalonAgentId.make("helper")],
        other: true,
      });
      assert.isTrue(yield* stop.isPaused(orgId));
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("a pause whose routines alone won't pause names no agent", () =>
    Effect.gen(function* () {
      yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(
          yield* recordingRoutines([], Effect.die("routines unavailable")),
        ),
      );
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [],
        other: true,
      });
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["a retry stops it", "it ends on its own"] as const)(
    "any reader sees what a pause left running until %s, then the pause line and a refresh",
    (ending) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        const hub = yield* AvalonRefreshHub;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const memberId = AvalonPersonId.make("invented-member");
        const helper = AvalonAgentId.make("invented-helper");
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES (${memberId}, ${orgId}, 'invented-member', 'Invented Member', '2026-11-08T00:00:00.000Z')`;
        yield* scopesNamed(orgId);
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${helper}, ${orgId}, 'Helper', 'lead', ${memberId}, '2026-11-08T00:00:00.000Z')`;
        const stuck = [
          ThreadId.make("avalon-chat:stuck-session"),
          ThreadId.make("avalon-chat:helper"),
        ];
        for (const [index, threadId] of stuck.entries()) {
          yield* launchThread(threadId);
          yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
            VALUES (${threadId}, ${orgId}, ${index === 0 ? agentId : helper}, '2026-11-09T00:00:00.000Z', NULL)`;
        }
        yield* worker.drain();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* stop.attach(
              yield* AvalonStop.makeFanOut(yield* recordingRoutines([])).pipe(
                Effect.provideService(ThreadManagement.ThreadManagementService, {
                  ...threads,
                  getThreadProjection: (threadId) =>
                    stuck.includes(threadId)
                      ? Effect.die("unreadable projection")
                      : threads.getThreadProjection(threadId),
                }),
              ),
            );
            yield* Effect.flip(stop.pause(owner, { orgId }));
          }),
        );
        // Any device, any time: the owner's read names both agents; a member names only theirs.
        assert.deepStrictEqual(stillRunningOf(yield* stop.view(owner, orgId)), {
          agents: [helper, agentId].toSorted(),
          other: false,
        });
        const member = [{ _tag: "person" as const, orgId, personId: memberId }];
        assert.deepStrictEqual(stillRunningOf(yield* stop.view(member, orgId)), {
          agents: [helper],
          other: false,
          hiddenAgents: 1,
        });
        // Nothing says all stopped while it runs, and screens heard the pause.
        assert.isEmpty(
          yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
        );
        assert.strictEqual(hub.stopRevision(orgId), 1);

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* watchPausedRuns(stop);
            if (ending === "a retry stops it") {
              yield* stop.attach(yield* AvalonStop.makeFanOut(yield* recordingRoutines([])));
              const again = yield* stop.pause(owner, { orgId });
              assert.notProperty(again, "stillRunning");
              // The retry moved it; the watch may also have, for the runs it ended.
              assert.isAbove(hub.stopRevision(orgId), 1);
            } else {
              for (const threadId of stuck) {
                const projection = yield* threads.getThreadProjection(threadId);
                yield* threads.interruptThread({
                  projectId: projection.thread.projectId,
                  threadId,
                  runId: projection.runs.at(-1)!.id,
                  commandId: CommandId.make(`invented-provider-ends:${threadId}`),
                  reason: "Finished",
                });
              }
            }
            yield* worker.drain();
            yield* TestClock.adjust("1 second");
            for (const threadId of stuck)
              assert.strictEqual(yield* lastRunStatus(threadId), "interrupted");
            assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
            assert.lengthOf(
              yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
              1,
            );
            // Without a press here, only the watch's read moved it.
            if (ending === "it ends on its own") assert.isAbove(hub.stopRevision(orgId), 1);
          }),
        );
      }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("Try again through the same fan-out sends again a stop the engine refused", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const engine = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const leadThread = ThreadId.make("avalon-lead-refused-stop");
      yield* launchThread(leadThread);
      yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* worker.drain();
      // The engine refuses the first stop under the fan-out's own command id and records that.
      let refuse = true;
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(Option.none()).pipe(
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            interruptThread: (input) => {
              if (!refuse) return threads.interruptThread(input);
              refuse = false;
              return engine
                .dispatch({
                  type: "run.interrupt",
                  commandId: input.commandId,
                  threadId: input.threadId,
                  runId: RunId.make("invented-gone-run"),
                })
                .pipe(Effect.andThen(Effect.die("the engine took a stop it can't apply")));
            },
          }),
        ),
      );
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [agentId],
        other: false,
      });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM orchestration_command_receipts
          WHERE command_id LIKE ${`${STORED_ID.stop}%`} AND status = 'rejected'`,
        1,
      );

      const again = yield* stop.pause(owner, { orgId });
      assert.notProperty(again, "stillRunning");
      yield* worker.drain();
      yield* TestClock.adjust("1 second");
      assert.strictEqual(yield* lastRunStatus(leadThread), "interrupted");
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
        1,
      );
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("Try again through the same fan-out sends again a task's stop the engine refused", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const engine = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const leadThread = ThreadId.make("avalon-lead-refused-task-stop");
      yield* launchThread(leadThread);
      yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* worker.drain();
      // A task running under the lead since before the clock's start, so any stop comes after it.
      yield* taskRow(
        leadThread,
        "task:invented-child",
        "invented-child",
        taskPayload("task:invented-child", leadThread, "invented-child"),
      );
      yield* runRow(
        "invented-child",
        "invented-child-run",
        0,
        "running",
        "1970-01-01T00:00:00.000Z",
      );
      // The engine rejects the child's first stop under its real id; a later one it accepts.
      const sent: Array<string> = [];
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(Option.none()).pipe(
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            stopDelegatedTasks: (input) => {
              const commandId = CommandId.make(`${input.commandId}:stop:invented-child`);
              sent.push(commandId);
              return sent.length === 1
                ? engine
                    .dispatch({
                      type: "run.interrupt",
                      commandId,
                      threadId: leadThread,
                      runId: RunId.make("invented-gone-run"),
                    })
                    .pipe(Effect.andThen(Effect.die("the engine took a stop it can't apply")))
                : engine
                    .dispatch({
                      type: "thread.stop",
                      commandId,
                      threadId: leadThread,
                      stopDelegatedTasks: false,
                    })
                    .pipe(Effect.asVoid);
            },
          }),
        ),
      );
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [agentId],
        other: false,
      });
      assert.lengthOf(
        yield* sql`SELECT 1 FROM orchestration_command_receipts
          WHERE command_id LIKE ${`${STORED_ID.stopTasks}%`} AND status = 'rejected'`,
        1,
      );

      const again = yield* stop.pause(owner, { orgId });
      assert.lengthOf(sent, 2);
      assert.notStrictEqual(sent[1], sent[0]);
      // Accepted this time, but the task's run counts until it ends.
      yield* worker.drain();
      assert.deepStrictEqual(stillRunningOf(again), { agents: [agentId], other: false });
      assert.deepStrictEqual(stillRunningOf(yield* stop.view(owner, orgId)), {
        agents: [agentId],
        other: false,
      });
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'interrupted'
        WHERE run_id = 'invented-child-run'`;
      assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect(
    "a press whose run's stop fails still stops that thread's tasks on the same press",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const leadThread = ThreadId.make("avalon-lead-run-refuses");
        yield* launchThread(leadThread);
        yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
        const tasksStopped: Array<string> = [];
        yield* stop.attach(
          yield* AvalonStop.makeFanOut(Option.none()).pipe(
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              interruptThread: () => Effect.die("the run refused its stop"),
              stopDelegatedTasks: (input) =>
                Effect.sync(() => void tasksStopped.push(input.threadId)).pipe(
                  Effect.andThen(threads.stopDelegatedTasks(input)),
                ),
            }),
          ),
        );
        const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
        assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
          agents: [agentId],
          other: false,
        });
        assert.deepStrictEqual(tasksStopped, [leadThread]);
      }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect(
    "a run under an ended session through a task the app doesn't own neither holds nor stops it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const hub = yield* AvalonRefreshHub;
        yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:ended-native', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z',
          '2026-11-09T01:00:00.000Z')`;
        yield* taskRow(
          "avalon-chat:ended-native",
          "task:native",
          "native-child",
          "{}",
          "provider_native",
        );
        yield* runRow("native-child", "native-child-run", 0, "running");
        const read: Array<string> = [];
        yield* stop.attach(
          yield* AvalonStop.makeFanOut(Option.none()).pipe(
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              getThreadProjection: (threadId) =>
                Effect.sync(() => read.push(threadId)).pipe(
                  Effect.andThen(threads.getThreadProjection(threadId)),
                ),
            }),
          ),
        );
        const paused = yield* stop.pause(owner, { orgId });
        assert.notProperty(paused, "stillRunning");
        assert.notInclude(read, "avalon-chat:ended-native");
        // Its run's end isn't the paused company's either.
        const before = hub.stopRevision(orgId);
        yield* stop.runEnded(ThreadId.make("native-child"));
        yield* TestClock.adjust("1 second");
        assert.strictEqual(hub.stopRevision(orgId), before);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("each company's pause reads and stops only its own threads", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      // A second company whose sessions, open and ended, have live runs of their own.
      yield* sql`INSERT INTO avalon_orgs VALUES ('other-org', 'Other', '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('other-lead', 'other-org', 'Other', 'lead', 'owner', '2026-11-08T00:00:00.000Z')`;
      for (const [thread, org, agent, ended] of [
        ["avalon-chat:ours-open", orgId, agentId, null],
        ["avalon-chat:ours-ended", orgId, agentId, "2026-11-09T01:00:00.000Z"],
        ["avalon-chat:theirs-open", "other-org", "other-lead", null],
        ["avalon-chat:theirs-ended", "other-org", "other-lead", "2026-11-09T01:00:00.000Z"],
      ] as const)
        yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
          VALUES (${thread}, ${org}, ${agent}, '2026-11-09T00:00:00.000Z', ${ended})`;
      yield* runRow("avalon-chat:ours-open", "ours-open-run", 0, "running");
      yield* taskRow("avalon-chat:ours-ended", "task:ours", "ours-child");
      yield* runRow("ours-child", "ours-child-run", 0, "running");
      yield* runRow("avalon-chat:theirs-open", "theirs-open-run", 0, "running");
      yield* taskRow("avalon-chat:theirs-ended", "task:theirs", "theirs-child");
      yield* runRow("theirs-child", "theirs-child-run", 0, "running");
      const read: Array<string> = [];
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(Option.none()).pipe(
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            getThreadProjection: (threadId) =>
              Effect.sync(() => read.push(threadId)).pipe(Effect.andThen(Effect.die("unread"))),
          }),
        ),
      );
      const failure = yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.deepStrictEqual("stillRunning" in failure ? failure.stillRunning : null, {
        agents: [agentId],
        other: false,
      });
      assert.sameMembers(read, ["avalon-chat:ours-open", "avalon-chat:ours-ended"]);
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'interrupted'
        WHERE run_id IN ('ours-open-run', 'ours-child-run')`;
      assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a pause stops a thread's running run and the run queued behind it", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const leadThread = ThreadId.make("avalon-lead-queued-behind");
      yield* launchThread(leadThread);
      yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* worker.drain();
      const next = yield* threads.sendToThread({
        commandId: CommandId.make("invented-queued-send"),
        projectId: ProjectId.make(`${STORED_ID.prefix}org`),
        threadId: leadThread,
        mode: "queue",
        messageId: MessageId.make("invented-queued-message"),
        text: "Next",
        attachments: [],
        createdBy: "system",
        creationSource: "server",
      });
      assert.strictEqual(next.delivery, "queued");
      yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
      const paused = yield* stop.pause(owner, { orgId });
      assert.notProperty(paused, "stillRunning");
      yield* worker.drain();
      yield* TestClock.adjust("1 second");
      const { runs } = yield* threads.getThreadProjection(leadThread);
      assert.lengthOf(runs, 2);
      assert.isEmpty(
        runs.filter((run) => run.status === "queued" || ThreadManagement.isActiveRun(run)),
      );
    }).pipe(Effect.provide(harness({ untilInterrupted: true })), provideDeterministicTestRuntime),
  );

  it.effect("a routine left unpaused is not work still running", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      // A host without routines never pauses their switches; nothing runs while the company is paused.
      yield* stop.attach(quietFanOut());
      yield* sql`INSERT INTO avalon_routine_preferences (org_id, routine, enabled, paused)
        VALUES (${orgId}, 'morning_brief', 1, 0)`;
      const paused = yield* stop.pause(owner, { orgId });
      assert.notProperty(paused, "stillRunning");
      assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
        1,
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "counts each live run under an agent, at any depth, until it ends, stopped or not",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        yield* stop.attach(quietFanOut());
        const paused = yield* stop.pause(owner, { orgId });
        assert.isTrue(paused.paused);
        const at = paused.paused ? DateTime.toEpochMillis(paused.pausedAt) : 0;
        const left = () => Effect.map(stop.view(owner, orgId), stillRunningOf);
        const runs = { agents: [agentId], other: false };
        const end = (runId: string) =>
          sql`UPDATE orchestration_v2_projection_runs SET status = 'interrupted' WHERE run_id = ${runId}`;
        yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:root', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', NULL)`;
        yield* runRow("avalon-chat:root", "root-run", 0, "running");
        // A stop the engine accepted is not an end.
        yield* acceptedStop(`${STORED_ID.stop}avalon-chat:root:${at}:root-run:invented-press`);
        assert.deepStrictEqual(yield* left(), runs);
        yield* end("root-run");
        assert.isUndefined(yield* left());

        // Each task's run counts until it ends, and so does a task's own task.
        const tasks = `${STORED_ID.stopTasks}avalon-chat:root:${at}:invented-press`;
        for (const child of ["child-a", "child-b"]) {
          yield* taskRow("avalon-chat:root", `task:${child}`, child);
          yield* runRow(child, `${child}-run`, 0, "running");
          yield* acceptedStop(`${tasks}:stop:${child}`);
        }
        yield* taskRow("child-a", "task:grandchild", "grandchild");
        yield* runRow("grandchild", "grandchild-run", 0, "running");
        yield* acceptedStop(`${tasks}:stop:grandchild`);
        for (const runId of ["child-a-run", "child-b-run", "grandchild-run"]) {
          assert.deepStrictEqual(yield* left(), runs);
          yield* end(runId);
        }
        assert.isUndefined(yield* left());

        // A task's queued run counts; one a stop held in its queue can't start, so it doesn't.
        yield* runRow("child-b", "child-b-later", 1, "queued", "2026-11-09T00:00:05.000Z");
        assert.deepStrictEqual(yield* left(), runs);
        const hold = (runId: string) =>
          sql`UPDATE orchestration_v2_projection_runs
            SET payload_json = json_set(payload_json, '$.queueHeld', json('true')) WHERE run_id = ${runId}`;
        yield* hold("child-b-later");
        assert.isUndefined(yield* left());
        // On the agent's own thread a held run still counts: a pause's stop cancels it there.
        yield* runRow("avalon-chat:root", "root-held", 1, "queued", "2026-11-09T00:00:05.000Z");
        yield* hold("root-held");
        assert.deepStrictEqual(yield* left(), runs);
        yield* end("root-held");
        assert.isUndefined(yield* left());

        // A provider's own subagent thread under the agent is a person's own run: the stop leaves
        // it, so it isn't counted either.
        yield* taskRow("avalon-chat:root", "task:native", "native-child", "{}", "provider_native");
        yield* runRow("native-child", "native-child-run", 0, "running");
        assert.isUndefined(yield* left());

        // A task in a linked environment counts until it ends here.
        yield* taskRow("avalon-chat:root", "task:remote", null, '{"remoteChild":{}}');
        assert.deepStrictEqual(yield* left(), runs);
        yield* sql`UPDATE orchestration_v2_projection_subagents SET status = 'interrupted' WHERE subagent_id = 'task:remote'`;
        assert.isUndefined(yield* left());
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "a run that ignores its stop stays listed, Try again stops it again, and its end posts the pause line",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const leadThread = ThreadId.make("avalon-lead-ignores-stop");
          yield* startThread(leadThread);
          yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          const sent: Array<string> = [];
          yield* watchPausedRuns(stop);
          yield* stop.attach(
            yield* AvalonStop.makeFanOut(Option.none()).pipe(
              Effect.provideService(ThreadManagement.ThreadManagementService, {
                ...threads,
                interruptThread: (input) =>
                  Effect.sync(() => sent.push(input.commandId)).pipe(
                    Effect.andThen(threads.interruptThread(input)),
                  ),
              }),
            ),
          );
          const accepted = (commandId: string | undefined) =>
            sql`SELECT 1 FROM orchestration_command_receipts
              WHERE command_id = ${commandId ?? ""} AND status = 'accepted'`;
          const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;
          const listed = { agents: [agentId], other: false };

          // The engine takes the stop; the provider hasn't let go of the run.
          const paused = yield* stop.pause(owner, { orgId });
          assert.lengthOf(sent, 1);
          assert.lengthOf(yield* accepted(sent[0]), 1);
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* lastRunStatus(leadThread));
          assert.deepStrictEqual(stillRunningOf(paused), listed);
          assert.deepStrictEqual(stillRunningOf(yield* stop.view(owner, orgId)), listed);
          assert.isEmpty(yield* line);

          // Try again stops the same live run again, under its own id, and the engine takes it.
          const again = yield* stop.pause(owner, { orgId });
          assert.lengthOf(sent, 2);
          assert.notStrictEqual(sent[1], sent[0]);
          assert.lengthOf(yield* accepted(sent[1]), 1);
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* lastRunStatus(leadThread));
          assert.deepStrictEqual(stillRunningOf(again), listed);
          assert.isEmpty(yield* line);

          yield* letGo(release);
          assert.strictEqual(yield* lastRunStatus(leadThread), "interrupted");
          assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
          assert.lengthOf(yield* line, 1);
        }).pipe(Effect.provide(harness({ untilInterrupted: true, holdInterrupt: release })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a delegated task's run that outlives its stop stays listed, is stopped again, and its end posts the pause line",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          // The lead's own run ended before; only its task's run is live.
          const leadThread = ThreadId.make("avalon-lead-with-task");
          const child = ThreadId.make("avalon-task-thread");
          yield* launchThread(leadThread);
          yield* worker.drain();
          const leadProjection = yield* threads.getThreadProjection(leadThread);
          yield* threads.interruptThread({
            projectId: leadProjection.thread.projectId,
            threadId: leadThread,
            runId: leadProjection.runs.at(-1)!.id,
            commandId: CommandId.make("invented-lead-ended"),
          });
          yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* startThread(child);
          yield* taskRow(
            leadThread,
            "task:invented",
            child,
            JSON.stringify({
              id: "task:invented",
              threadId: leadThread,
              runId: null,
              parentNodeId: "node",
              origin: "app_owned",
              createdBy: "agent",
              driver: "claudeAgent",
              providerInstanceId: "claudeAgent",
              providerThreadId: null,
              childThreadId: child,
              nativeTaskRef: null,
              prompt: "Invented task",
              title: null,
              model: null,
              status: "running",
              result: null,
              startedAt: null,
              completedAt: null,
              updatedAt: "2026-11-09T00:00:00.000Z",
            }),
          );
          yield* watchPausedRuns(stop);
          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          const taskStops = sql`SELECT 1 FROM orchestration_command_receipts
            WHERE command_id LIKE ${`${STORED_ID.stopTasks}%:stop:${child}`} AND status = 'accepted'`;
          const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;
          const listed = { agents: [agentId], other: false };

          const paused = yield* stop.pause(owner, { orgId });
          assert.strictEqual(yield* lastRunStatus(leadThread), "interrupted");
          assert.lengthOf(yield* taskStops, 1);
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* lastRunStatus(child));
          assert.deepStrictEqual(stillRunningOf(paused), listed);
          assert.isEmpty(yield* line);

          const again = yield* stop.pause(owner, { orgId });
          assert.lengthOf(yield* taskStops, 2);
          assert.include(ThreadManagement.ACTIVE_RUN_STATUSES, yield* lastRunStatus(child));
          assert.deepStrictEqual(stillRunningOf(again), listed);
          assert.isEmpty(yield* line);

          // The task's own run ends; the watch reads it on the task's thread.
          yield* letGo(release);
          assert.strictEqual(yield* lastRunStatus(child), "interrupted");
          assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
          assert.lengthOf(yield* line, 1);
        }).pipe(Effect.provide(harness({ untilInterrupted: true, holdInterrupt: release })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "a run a restart's catch-up stops that ends before the pause watch subscribes still posts the pause line",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const leadThread = ThreadId.make("avalon-lead-across-restart");
          yield* startThread(leadThread);
          yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;
          // Before the restart: paused, the run asked to stop and still going.
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
              yield* stop.pause(owner, { orgId });
            }),
          );
          // After it: the watch starts but its stream is slow to subscribe; the catch-up stops
          // the run again, and the run ends meanwhile.
          const subscribed = yield* Deferred.make<void>();
          const late = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
            Stream.unwrap(Deferred.await(subscribed).pipe(Effect.as(stream)));
          yield* watchPausedRuns(stop).pipe(
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              streamStoredEventsFrom: (input) => late(threads.streamStoredEventsFrom(input)),
              streamDomainEvents: late(threads.streamDomainEvents),
            }),
          );
          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          assert.deepStrictEqual(stillRunningOf(yield* stop.view(owner, orgId)), {
            agents: [agentId],
            other: false,
          });
          yield* letGo(release);
          assert.strictEqual(yield* lastRunStatus(leadThread), "interrupted");
          assert.isEmpty(yield* line);

          yield* Deferred.succeed(subscribed, undefined);
          yield* TestClock.adjust("1 second");
          yield* TestClock.adjust("1 second");
          assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
          assert.lengthOf(yield* line, 1);
        }).pipe(Effect.provide(harness({ untilInterrupted: true, holdInterrupt: release })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "after its stream fails, the pause watch goes on from the newest event and reads every pause once",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const leadThread = ThreadId.make("avalon-lead-watch-drops");
          yield* startThread(leadThread);
          yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;
          // The first run stream drops on cue; every later one is the real stream.
          const drop = yield* Deferred.make<void>();
          const asked: Array<{ readonly eventType?: string; readonly afterSequence?: number }> = [];
          let dropped = false;
          yield* watchPausedRuns(stop).pipe(
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              streamStoredEventsFrom: (input) => {
                asked.push({ ...input });
                if (input?.eventType !== "run.updated" || dropped)
                  return threads.streamStoredEventsFrom(input);
                dropped = true;
                return Stream.unwrap(
                  Deferred.await(drop).pipe(Effect.as(Stream.die("invented stream drop"))),
                );
              },
            }),
          );
          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          yield* stop.pause(owner, { orgId });
          assert.deepStrictEqual(stillRunningOf(yield* stop.view(owner, orgId)), {
            agents: [agentId],
            other: false,
          });

          // The stream drops and the run ends before it comes back.
          yield* Deferred.succeed(drop, undefined);
          yield* Deferred.succeed(release, undefined);
          yield* runInterrupted(leadThread);
          yield* letGo(release);
          assert.strictEqual(yield* lastRunStatus(leadThread), "interrupted");
          assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
          assert.lengthOf(yield* line, 1);
          // Only the two event types it needs, and the reconnect starts from the newest event.
          assert.deepStrictEqual(
            asked.map((input) => input.eventType),
            ["run.updated", "subagent.updated", "run.updated"],
          );
          assert.isAbove(asked[2]?.afterSequence ?? 0, asked[0]?.afterSequence ?? 0);
          // The run's end was stored before the reconnect's start: the re-check delivered it.
          const [ended] = yield* sql<{ sequence: number }>`SELECT MIN(sequence) AS sequence
            FROM orchestration_events WHERE event_type = 'run.updated'
              AND json_extract(payload_json, '$.threadId') = ${leadThread}
              AND json_extract(payload_json, '$.status') = 'interrupted'`;
          assert.isNotNull(ended?.sequence ?? null);
          assert.isAtMost(ended!.sequence, asked[2]?.afterSequence ?? 0);
        }).pipe(Effect.provide(harness({ untilInterrupted: true, holdInterrupt: release })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a task's queued run that a stop holds later clears it and posts the pause line", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const sink = yield* EventSink.EventSinkV2;
      const task = ThreadId.make("avalon-task-queued");
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:root', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', NULL)`;
      yield* launchThread(task);
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
      yield* taskRow("avalon-chat:root", "task:queued", task);
      yield* watchPausedRuns(stop);
      yield* stop.attach(quietFanOut());
      const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;
      const paused = yield* stop.pause(owner, { orgId });
      assert.deepStrictEqual(stillRunningOf(paused), { agents: [agentId], other: false });
      assert.isEmpty(yield* line);

      // A stop from elsewhere holds the task's run in its queue; no run ends.
      const run = (yield* threads.getThreadProjection(task)).runs.at(-1)!;
      yield* sink.write({
        events: [
          {
            id: EventId.make("invented-held"),
            type: "run.updated",
            threadId: task,
            runId: run.id,
            providerInstanceId: run.providerInstanceId,
            occurredAt: yield* DateTime.now,
            payload: { ...run, status: "queued", queueHeld: true },
          },
        ],
      });
      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("1 second");
      assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
      assert.lengthOf(yield* line, 1);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "a live run under a timed-out tidy-up or an ended chat session, or under its task, is counted and stopped",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const dream = ThreadId.make(`${STORED_ID.dream}silent:extract`);
          const session = ThreadId.make("avalon-chat:aborted-session");
          yield* startThread(dream);
          yield* startThread(session);
          // An ended session whose own run ended, with a task whose run goes on.
          const parent = ThreadId.make("avalon-chat:ended-parent");
          const child = ThreadId.make("avalon-task-under-ended");
          yield* launchThread(parent);
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          const parentProjection = yield* threads.getThreadProjection(parent);
          yield* threads.interruptThread({
            projectId: parentProjection.thread.projectId,
            threadId: parent,
            runId: parentProjection.runs.at(-1)!.id,
            commandId: CommandId.make("invented-parent-ended"),
          });
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          assert.isTrue(
            ThreadManagement.isTerminalRunStatus((yield* lastRunStatus(parent))!),
            "the parent's own run ended before the pause",
          );
          yield* startThread(child);
          yield* taskRow(
            parent,
            "task:under-ended",
            child,
            taskPayload("task:under-ended", parent, child),
          );
          // An ended session whose task only has a run a stop held, which can't start.
          yield* taskRow("avalon-chat:ended-held", "task:held-only", "held-child");
          yield* runRow("held-child", "held-child-run", 0, "queued");
          yield* sql`UPDATE orchestration_v2_projection_runs
            SET payload_json = json_set(payload_json, '$.queueHeld', json('true'))
            WHERE run_id = 'held-child-run'`;
          // Each row says it ended; its provider run goes on.
          yield* sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, material_from, material_until, started_at, thread_id, ended_at)
            VALUES (${orgId}, '2026-11-08', 'silent', 0, 'failed', 'dream/2026-11-08', 0, 0, 0, ${dream}, 1)`;
          yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
            VALUES (${session}, ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z'),
              (${parent}, ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z'),
              ('avalon-chat:ended-held', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z'),
              ('avalon-chat:ended-idle', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', '2026-11-09T01:00:00.000Z')`;
          yield* watchPausedRuns(stop);
          const read: Array<string> = [];
          yield* stop.attach(
            yield* AvalonStop.makeFanOut(Option.none()).pipe(
              Effect.provideService(ThreadManagement.ThreadManagementService, {
                ...threads,
                getThreadProjection: (threadId) =>
                  Effect.sync(() => read.push(threadId)).pipe(
                    Effect.andThen(threads.getThreadProjection(threadId)),
                  ),
              }),
            ),
          );
          const stopped = (threadId: string) =>
            sql`SELECT 1 FROM orchestration_command_receipts
              WHERE command_id LIKE ${`${STORED_ID.stop}${threadId}:%`} AND status = 'accepted'`;
          const line = sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`;

          const paused = yield* stop.pause(owner, { orgId });
          assert.deepStrictEqual(stillRunningOf(paused), { agents: [agentId], other: true });
          assert.lengthOf(yield* stopped(dream), 1);
          assert.lengthOf(yield* stopped(session), 1);
          assert.lengthOf(
            yield* sql`SELECT 1 FROM orchestration_command_receipts
              WHERE command_id LIKE ${`${STORED_ID.stopTasks}${parent}:%:stop:${child}`} AND status = 'accepted'`,
            1,
          );
          // Ended sessions with nothing that can run are neither read nor stopped.
          assert.includeMembers(read, [dream, session, parent]);
          assert.notInclude(read, "avalon-chat:ended-idle");
          assert.notInclude(read, "avalon-chat:ended-held");
          assert.isEmpty(yield* line);

          yield* letGo(release);
          assert.strictEqual(yield* lastRunStatus(dream), "interrupted");
          assert.strictEqual(yield* lastRunStatus(session), "interrupted");
          assert.strictEqual(yield* lastRunStatus(child), "interrupted");
          assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
          assert.lengthOf(yield* line, 1);
        }).pipe(Effect.provide(harness({ untilInterrupted: true, holdInterrupt: release })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a resume while work still runs still says which waiting work expired", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* stop.attach(quietFanOut());
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:root', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', NULL)`;
      yield* runRow("avalon-chat:root", "never-stopped", 0, "running");
      const systemLines = sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND author_kind = 'system' ORDER BY seq`;
      yield* stop.pause(owner, { orgId });
      assert.isEmpty(yield* systemLines);
      yield* queue.enqueue(event("old-routine"));
      yield* TestClock.adjust("25 hours");
      yield* stop.resume(owner, { orgId });
      assert.deepStrictEqual(
        (yield* systemLines).map((line) => line.body.split("\n")[0]),
        ["Avalon Flow resumed. 1 queued event expired."],
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a failed pause posts no pause line, even where nothing it can read still runs", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      yield* stop.attach({
        ...quietFanOut(),
        pause: (failedOrg) =>
          Effect.fail(
            new AvalonStop.AvalonStopFanOutError({
              orgId: failedOrg,
              cause: "unreadable projection",
              stillRunning: { agents: [agentId], other: false },
            }),
          ),
      });
      yield* Effect.flip(stop.pause(owner, { orgId }));
      assert.notProperty(yield* stop.view(owner, orgId), "stillRunning");
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a run's end doesn't wait while a pause holds the company", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const entered = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      yield* stop.attach({
        ...quietFanOut(),
        pause: () =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(gate))),
      });
      yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at, ended_at)
        VALUES ('avalon-chat:root', ${orgId}, ${agentId}, '2026-11-09T00:00:00.000Z', NULL)`;
      const pressing = yield* stop.pause(owner, { orgId }).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      // The pause holds the company's lock; the watch's call returns anyway.
      yield* stop.runEnded(ThreadId.make("avalon-chat:root"));
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(pressing);
      yield* TestClock.adjust("1 second");
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND body = ${AvalonStop.PAUSED_NOTICE}`,
        1,
      );
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a resume during a slow pause fan-out waits for it and leaves routines running", () =>
    Effect.gen(function* () {
      yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const entered = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const log: Array<string> = [];
      yield* stop.attach(
        yield* AvalonStop.makeFanOut(
          yield* recordingRoutines(
            log,
            Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(gate))),
          ),
        ),
      );
      const pausing = yield* stop.pause(owner, { orgId }).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      const resuming = yield* Effect.sleep("1 second").pipe(
        Effect.andThen(stop.resume(owner, { orgId })),
        Effect.forkChild,
      );
      // Runs the resume until it finishes or blocks, with routines still pausing.
      yield* TestClock.adjust("1 second");
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(pausing);
      yield* Fiber.join(resuming);
      assert.deepStrictEqual(log, ["pause", "resume"]);
      assert.isFalse(yield* stop.isPaused(orgId));
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("attach resumes routines a resume left paused while detached or failing", () =>
    Effect.gen(function* () {
      yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      const log: Array<string> = [];
      const failing = yield* recordingRoutines(log, Effect.void, () =>
        Effect.fail(new Routines.AvalonRoutinesError({ orgId, cause: "unavailable" })),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* stop.attach(yield* AvalonStop.makeFanOut(failing));
          yield* stop.pause(owner, { orgId });
          yield* stop.resume(owner, { orgId });
        }),
      );
      // A restart: this pause and resume run before the lead runtime attaches.
      yield* TestClock.adjust("1 second");
      yield* stop.pause(owner, { orgId });
      yield* stop.resume(owner, { orgId });
      assert.deepStrictEqual(log, ["pause"]);

      yield* stop.attach(yield* AvalonStop.makeFanOut(yield* recordingRoutines(log)));
      assert.deepStrictEqual(log, ["pause", "resume"]);
      assert.isFalse(yield* stop.isPaused(orgId));
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("a restart's pause catch-up that fails is tried again until it stops the work", () =>
    Effect.gen(function* () {
      yield* seed;
      const stop = yield* AvalonStop.AvalonStop;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* stop.attach(yield* AvalonStop.makeFanOut(yield* recordingRoutines([])));
          yield* stop.pause(owner, { orgId });
        }),
      );
      // After a restart, the first catch-up can't reach the routines.
      const log: Array<string> = [];
      let tries = 0;
      const flaky = yield* recordingRoutines(
        log,
        Effect.suspend(() =>
          tries++ === 0
            ? Effect.die(new Routines.AvalonRoutinesError({ orgId, cause: "unavailable" }))
            : Effect.void,
        ),
      );
      yield* stop.attach(yield* AvalonStop.makeFanOut(flaky));
      assert.deepStrictEqual(log, []);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(log, ["pause"]);
      assert.isTrue(yield* stop.isPaused(orgId));
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "a restart's catch-up that gives up says so on the pause line until a pause lands",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* stop.attach(yield* AvalonStop.makeFanOut(yield* recordingRoutines([])));
            yield* stop.pause(owner, { orgId });
          }),
        );
        const line = Effect.map(
          sql<{
            body: string;
          }>`SELECT body FROM avalon_messages WHERE org_id = ${orgId} ORDER BY seq`,
          (rows) => rows.map((row) => row.body),
        );
        // After a restart, the routines can't be reached for the first try and 20 more.
        let tries = 0;
        const down = yield* recordingRoutines(
          [],
          Effect.suspend(() =>
            ++tries <= 21
              ? Effect.die(new Routines.AvalonRoutinesError({ orgId, cause: "unavailable" }))
              : Effect.void,
          ),
        );
        yield* stop.attach(yield* AvalonStop.makeFanOut(down));
        yield* TestClock.adjust(999);
        assert.strictEqual(tries, 1);
        yield* TestClock.adjust(1);
        assert.strictEqual(tries, 2);
        yield* TestClock.adjust("10 minutes");
        assert.strictEqual(tries, 21);
        assert.deepStrictEqual(yield* line, [AvalonStop.STOP_INCOMPLETE_NOTICE]);
        assert.isTrue(yield* stop.isPaused(orgId));
        // Stopping again goes through: the line is true again.
        yield* stop.pause(owner, { orgId });
        assert.deepStrictEqual(yield* line, [AvalonStop.PAUSED_NOTICE]);
        // Resume clears it either way.
        yield* sql`UPDATE avalon_messages SET body = ${AvalonStop.STOP_INCOMPLETE_NOTICE} WHERE org_id = ${orgId}`;
        yield* stop.resume(owner, { orgId });
        assert.match((yield* line)[0]!, /^Avalon Flow resumed\./);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("each press and a startup replay stop under command ids of their own", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const stop = yield* AvalonStop.AvalonStop;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const commandIds: Array<string> = [];
      const fanOut = AvalonStop.makeFanOut(Option.none()).pipe(
        Effect.provideService(ThreadManagement.ThreadManagementService, {
          ...threads,
          stopDelegatedTasks: (input) =>
            Effect.sync(() => commandIds.push(input.commandId)).pipe(
              Effect.andThen(threads.stopDelegatedTasks(input)),
            ),
        }),
      );
      const leadThread = ThreadId.make("avalon-lead-stop-test");
      yield* launchThread(leadThread);
      yield* sql`UPDATE avalon_leads SET thread_id = ${leadThread} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* stop.attach(yield* fanOut);
          yield* stop.pause(owner, { orgId });
          yield* stop.pause(owner, { orgId });
        }),
      );
      // The engine answers a known id without trying it again, so a repeat would send nothing.
      yield* stop.attach(yield* fanOut);
      assert.lengthOf(commandIds, 3);
      assert.lengthOf(new Set(commandIds), 3);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "active group member stops only the targeted turn in that chat; other turns, sent calls, and open cards stay intact; removed/non-members are hidden",
    () =>
      Effect.gen(function* () {
        const entered = yield* Queue.unbounded<ThreadId>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* AvalonIdentity;
          const stop = yield* AvalonStop.AvalonStop;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const startedAt = yield* Clock.currentTimeMillis;
          const createdAt = DateTime.formatIso(DateTime.makeUnsafe(startedAt));

          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
          // Allow concurrent wake-ups across chats (same agent in two chats + two agents in one chat).

          const secondAgent = AvalonAgentId.make("lead-two");
          yield* sql`INSERT INTO avalon_agents (agent_id, org_id, owner_person_id, role, display_name, created_at)
            VALUES (${secondAgent}, ${orgId}, 'owner', 'lead', 'Ops', ${createdAt})`;
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
            VALUES ('ops-dm', ${orgId}, 'direct', 'owner:lead-two', 0, ${createdAt})`;
          yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
            VALUES (${secondAgent}, ${orgId}, 'Ops', 0, '{}', '[]', 'ops-dm')`;

          const priyaId = AvalonPersonId.make("priya");
          const samId = AvalonPersonId.make("sam");
          const outsiderId = AvalonPersonId.make("outsider");
          const leftId = AvalonPersonId.make("left-member");
          for (const [id, name] of [
            [priyaId, "Priya"],
            [samId, "Sam"],
            [outsiderId, "Outsider"],
            [leftId, "Former"],
          ] as const) {
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
              VALUES (${id}, ${orgId}, ${id}, ${name}, ${createdAt})`;
            yield* scopesNamed(orgId);
          }

          const groupChat = AvalonChatId.make("team-group-1");
          const otherGroup = AvalonChatId.make("team-group-2");
          const samPrivate = AvalonChatId.make("sam-dm");
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES (${groupChat}, ${orgId}, 'team_group', 'Delivery', 3, ${createdAt}),
              (${otherGroup}, ${orgId}, 'team_group', 'Other', 1, ${createdAt})`;
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
            VALUES (${samPrivate}, ${orgId}, 'direct', 'sam:lead-two', 1, ${createdAt})`;

          // Group 1 has owner, active regular members Priya and Sam, and former member leftId.
          yield* sql`INSERT INTO avalon_chat_members
            (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
            VALUES
              ('m-g1-owner', ${orgId}, ${groupChat}, 'person', 'owner', 'owner', ${createdAt}, NULL),
              ('m-g1-priya', ${orgId}, ${groupChat}, 'person', ${priyaId}, 'member', ${createdAt}, NULL),
              ('m-g1-sam', ${orgId}, ${groupChat}, 'person', ${samId}, 'member', ${createdAt}, NULL),
              ('m-g1-left', ${orgId}, ${groupChat}, 'person', ${leftId}, 'member', ${createdAt}, ${createdAt}),
              ('m-g2-owner', ${orgId}, ${otherGroup}, 'person', 'owner', 'owner', ${createdAt}, NULL),
              ('m-g2-sam', ${orgId}, ${otherGroup}, 'person', ${samId}, 'member', ${createdAt}, NULL),
              ('m-dm-sam', ${orgId}, ${samPrivate}, 'person', ${samId}, 'member', ${createdAt}, NULL)`;

          const spawnTurn = (spec: {
            readonly key: string;
            readonly agent: AvalonAgentId;
            readonly chat: AvalonChatId;
            readonly asker: AvalonPersonId;
            readonly memberId: string;
            readonly seq: number;
          }) =>
            Effect.gen(function* () {
              const threadId = ThreadId.make(`t-${spec.key}`);
              const wakeupId = AvalonWakeupId.make(`w-${spec.key}`);
              const eventId = `e-${spec.key}`;
              const messageId = `msg-${spec.key}`;
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
                VALUES (${messageId}, ${orgId}, ${spec.chat}, ${spec.seq}, 'human', ${spec.asker},
                  ${spec.memberId}, 'member', 'text', 'Invented ask.', '[]', 'posted', ${createdAt})`;
              yield* identity.registerAgentThread({
                orgId,
                agentId: spec.agent,
                chatId: spec.chat,
                threadId,
              });
              yield* launchThread(threadId);
              assert.strictEqual(yield* Queue.take(entered), threadId);
              const runId = (yield* threads.getThreadProjection(threadId)).runs[0]!.id;
              yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at,
                status, event_ids, thread_id, run_id, reply_chat_id)
                VALUES (${orgId}, ${spec.agent}, ${wakeupId}, 'fixture', ${startedAt}, 'running',
                  json_array(${eventId}), ${threadId}, ${runId}, ${spec.chat})`;
              yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json,
                state, wakeup_id, received_at, queued_at)
                VALUES (${orgId}, ${spec.agent}, ${eventId}, 'chat.message', 'P2',
                  json_object('chatId', ${spec.chat}, 'messageId', ${messageId}), 'claimed',
                  ${wakeupId}, ${startedAt}, ${startedAt})`;
              return { threadId, wakeupId };
            });

          // Two turns running at once in groupChat, plus same agent in otherGroup and Sam's private DM.
          const g1TurnA = yield* spawnTurn({
            key: "g1-a",
            agent: agentId,
            chat: groupChat,
            asker: samId,
            memberId: "m-g1-sam",
            seq: 1,
          });
          const g1TurnB = yield* spawnTurn({
            key: "g1-b",
            agent: secondAgent,
            chat: groupChat,
            asker: priyaId,
            memberId: "m-g1-priya",
            seq: 2,
          });
          const g2SameAgent = yield* spawnTurn({
            key: "g2-a",
            agent: agentId,
            chat: otherGroup,
            asker: samId,
            memberId: "m-g2-sam",
            seq: 1,
          });
          const dmPrivate = yield* spawnTurn({
            key: "dm-sam",
            agent: secondAgent,
            chat: samPrivate,
            asker: samId,
            memberId: "m-dm-sam",
            seq: 1,
          });

          // Seed an already-sent connection call (mail/money) and an open Confirm card waiting for a tap.
          yield* sql`INSERT INTO avalon_connection_calls
            (org_id, call_id, connection_id, tool_name, agent_id, wakeup_id, mode, status, created_at)
            VALUES (${orgId}, 'call-sent-1', 'conn-1', 'mail_send', ${agentId}, ${g1TurnA.wakeupId}, 'ask', 'ok', ${startedAt})`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
            author_role, kind, body, mentions_json, status, created_at)
            VALUES ('msg-card-1', ${orgId}, ${groupChat}, 3, 'system',
              'member', 'text', '', '[]', 'posted', ${createdAt})`;
          yield* sql`INSERT INTO avalon_widgets
            (widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json, awaiting_json, closed_at, updated_at)
            VALUES ('card-open-1', ${orgId}, ${groupChat}, 'msg-card-1', 'native', 'choice', 1,
              '{"question":"Send receipt?"}', '[]', NULL, ${createdAt})`;

          const asPerson = (personId: AvalonPersonId) => [
            { _tag: "person" as const, orgId, personId },
          ];
          const errorOf = <A, E>(eff: Effect.Effect<A, E>) =>
            eff.pipe(
              Effect.flip,
              Effect.map((e) => {
                const { reason, message } = e as {
                  readonly reason?: string;
                  readonly message?: string;
                };
                return { reason, message };
              }),
            );

          // Non-member and removed member receive the exact same answer as for a missing chat/run.
          const missingRunErr = yield* errorOf(
            stop.interrupt(asPerson(outsiderId), {
              orgId,
              wakeupId: AvalonWakeupId.make("no-such-wakeup"),
            }),
          );
          const missingChatErr = yield* errorOf(
            stop.stopAll(asPerson(outsiderId), { chatId: AvalonChatId.make("no-such-chat") }),
          );
          for (const hidden of [outsiderId, leftId]) {
            assert.deepStrictEqual(
              yield* errorOf(
                stop.interrupt(asPerson(hidden), { orgId, wakeupId: g1TurnA.wakeupId }),
              ),
              missingRunErr,
            );
            assert.deepStrictEqual(
              yield* errorOf(stop.stopAll(asPerson(hidden), { chatId: groupChat })),
              missingChatErr,
            );
          }

          // Priya cannot stop turns in otherGroup or Sam's private DM by naming their IDs.
          assert.deepStrictEqual(
            yield* errorOf(stop.stopAll(asPerson(priyaId), { chatId: otherGroup })),
            missingChatErr,
          );
          assert.deepStrictEqual(
            yield* errorOf(stop.stopAll(asPerson(priyaId), { chatId: samPrivate })),
            missingChatErr,
          );
          assert.deepStrictEqual(
            yield* errorOf(
              stop.interrupt(asPerson(priyaId), { orgId, wakeupId: g2SameAgent.wakeupId }),
            ),
            missingRunErr,
          );
          assert.deepStrictEqual(
            yield* errorOf(
              stop.interrupt(asPerson(priyaId), { orgId, wakeupId: dmPrivate.wakeupId }),
            ),
            missingRunErr,
          );

          // Priya (active member) stops ONLY g1TurnA (started by Sam) via interrupt.
          assert.deepStrictEqual(
            yield* stop.interrupt(asPerson(priyaId), { orgId, wakeupId: g1TurnA.wakeupId }),
            { interrupted: true },
          );
          yield* worker.drain();
          assert.strictEqual(yield* lastRunStatus(g1TurnA.threadId), "interrupted");
          assert.strictEqual(yield* lastRunStatus(g1TurnB.threadId), "running");
          assert.strictEqual(yield* lastRunStatus(g2SameAgent.threadId), "running");
          assert.strictEqual(yield* lastRunStatus(dmPrivate.threadId), "running");

          // Settle the stopped notice: records who stopped it and reveals nothing else.
          yield* stop.settleStopped(orgId, g1TurnA.wakeupId);
          assert.deepStrictEqual(
            yield* sql<{ body: string }>`SELECT body FROM avalon_messages
              WHERE org_id = ${orgId} AND chat_id = ${groupChat}
                AND message_id = ${`${STORED_ID.stopped}${g1TurnA.wakeupId}`}`,
            [{ body: "Priya stopped Lead." }],
          );

          // Priya calls stopAll on groupChat: stops remaining g1TurnB, leaves otherGroup and dmPrivate running.
          assert.deepStrictEqual(yield* stop.stopAll(asPerson(priyaId), { chatId: groupChat }), {
            interrupted: 1,
            cancelled: 0,
          });
          yield* worker.drain();
          assert.strictEqual(yield* lastRunStatus(g1TurnB.threadId), "interrupted");
          assert.strictEqual(yield* lastRunStatus(g2SameAgent.threadId), "running");
          assert.strictEqual(yield* lastRunStatus(dmPrivate.threadId), "running");

          // Already-sent call stays ok, and the open Confirm card remains open and tappable.
          assert.deepStrictEqual(
            yield* sql<{ status: string }>`SELECT status FROM avalon_connection_calls
              WHERE org_id = ${orgId} AND call_id = 'call-sent-1'`,
            [{ status: "ok" }],
          );
          assert.deepStrictEqual(
            yield* sql<{ closedAt: string | null }>`SELECT closed_at AS "closedAt"
              FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = 'card-open-1'`,
            [{ closedAt: null }],
          );

          // Clean up remaining running turns so the test harness exits immediately.
          assert.deepStrictEqual(
            yield* stop.interrupt(asPerson(samId), { orgId, wakeupId: g2SameAgent.wakeupId }),
            { interrupted: true },
          );
          assert.deepStrictEqual(
            yield* stop.interrupt(asPerson(samId), { orgId, wakeupId: dmPrivate.wakeupId }),
            { interrupted: true },
          );
          yield* worker.drain();
        }).pipe(
          Effect.provide(
            harness({
              untilInterrupted: true,
              onTurn: ({ threadId }) => Queue.offer(entered, threadId).pipe(Effect.asVoid),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "active membership row alone never grants Stop when the person cannot read the chat (removed from company, a private task, taken out of its Space, archived chat)",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stop = yield* AvalonStop.AvalonStop;
        const at = "2026-11-08T00:00:00.000Z";
        const as = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];
        const errOf = <A, E>(eff: Effect.Effect<A, E>) =>
          eff.pipe(
            Effect.flip,
            Effect.map((e) => {
              const { reason, message } = e as {
                readonly reason?: string;
                readonly message?: string;
              };
              return { reason, message };
            }),
          );

        const demoted = AvalonPersonId.make("demoted");
        const removed = AvalonPersonId.make("removed-from-co");
        const member = AvalonPersonId.make("member-vis");
        const outsider = AvalonPersonId.make("outsider-vis");
        for (const id of [demoted, removed, member, outsider]) {
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
            VALUES (${id}, ${orgId}, ${id}, ${id}, ${at})`;
          yield* scopesNamed(orgId);
        }
        // Removed from the company, but still has an active avalon_chat_members row.
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE org_id = ${orgId} AND person_id = ${removed}`;
        yield* scopesNamed(orgId);

        // 2) Ordinary group where `removed` still has an active row (`left_at IS NULL`).
        const groupChat = AvalonChatId.make("group-removed-co");
        const wGroup = AvalonWakeupId.make("w-group-removed-co");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES (${groupChat}, ${orgId}, 'team_group', 'Ops', 0, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES ('m-gr-rem', ${orgId}, ${groupChat}, 'person', ${removed}, 'member', ${at}, NULL)`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
          VALUES (${orgId}, ${agentId}, ${wGroup}, 'fixture', 0, 'completed', json_array('e-gr'))`;
        yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json, state,
          wakeup_id, received_at, queued_at)
          VALUES (${orgId}, ${agentId}, 'e-gr', 'chat.message', 'P2',
            json_object('chatId', ${groupChat}, 'messageId', 'm-gr-1'), 'done', ${wGroup}, 0, 0)`;

        const by = AvalonPersonId.make("owner");
        yield* publishStarters(orgId, by);
        yield* worksInTasks(orgId, member, by);
        // 3) A private task's chat, while the member still has an active row.
        const privateTask = yield* addTask(orgId, by, {
          title: "Private task",
          also: { private: "yes" },
        });
        const taskChat = AvalonChatId.make("task-hidden-chat");
        const wTask = AvalonWakeupId.make("w-task-hidden");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, task_record_id, last_seq, created_at)
          VALUES (${taskChat}, ${orgId}, 'team_group', 'Private task', ${privateTask}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES ('m-tsk-mem', ${orgId}, ${taskChat}, 'person', ${member}, 'member', ${at}, NULL)`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
          VALUES (${orgId}, ${agentId}, ${wTask}, 'fixture', 0, 'completed', json_array('e-tsk'))`;
        yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json, state,
          wakeup_id, received_at, queued_at)
          VALUES (${orgId}, ${agentId}, 'e-tsk', 'chat.message', 'P2',
            json_object('chatId', ${taskChat}, 'messageId', 'm-tsk-1'), 'done', ${wTask}, 0, 0)`;

        // 4) A record's chat in a Space `member` was taken out of while the active row remains.
        const [client] = yield* addClients(orgId, by, ["Client Co"], [member]);
        const placeChat = AvalonChatId.make("place-removed-chat");
        const wPlace = AvalonWakeupId.make("w-place-removed");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, task_record_id, last_seq, created_at)
          VALUES (${placeChat}, ${orgId}, 'team_group', 'Client Co', ${client}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES ('m-plc-mem', ${orgId}, ${placeChat}, 'person', ${member}, 'member', ${at}, NULL)`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
          VALUES (${orgId}, ${agentId}, ${wPlace}, 'fixture', 0, 'completed', json_array('e-plc'))`;
        yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json, state,
          wakeup_id, received_at, queued_at)
          VALUES (${orgId}, ${agentId}, 'e-plc', 'chat.message', 'P2',
            json_object('chatId', ${placeChat}, 'messageId', 'm-plc-1'), 'done', ${wPlace}, 0, 0)`;
        assert.strictEqual(
          yield* avalonStopRule({ orgId, personId: member, target: { chatId: placeChat } }),
          "allowed",
        );
        yield* (yield* spaceStore()).setRoles(orgId, {
          space: "clients",
          person: member,
          roles: [],
          by,
        });

        // 5) Archived chat with a lingering active membership row.
        const archivedChat = AvalonChatId.make("archived-chat-1");
        const wArchived = AvalonWakeupId.make("w-archived-1");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, archived_at)
          VALUES (${archivedChat}, ${orgId}, 'team_group', 'Old', 0, ${at}, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, left_at)
          VALUES ('m-arc-mem', ${orgId}, ${archivedChat}, 'person', ${member}, 'member', ${at}, NULL)`;
        yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
          VALUES (${orgId}, ${agentId}, ${wArchived}, 'fixture', 0, 'completed', json_array('e-arc'))`;
        yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json, state,
          wakeup_id, received_at, queued_at)
          VALUES (${orgId}, ${agentId}, 'e-arc', 'chat.message', 'P2',
            json_object('chatId', ${archivedChat}, 'messageId', 'm-arc-1'), 'done', ${wArchived}, 0, 0)`;

        const missingRun = yield* errOf(
          stop.interrupt(as(outsider), { orgId, wakeupId: AvalonWakeupId.make("no-such-run") }),
        );
        const missingChat = yield* errOf(
          stop.stopAll(as(outsider), { chatId: AvalonChatId.make("no-such-chat") }),
        );

        // Every unreadable case returns "hidden" and matches missing-run / missing-chat identically.
        for (const [label, who, chatId, wakeupId] of [
          ["removed from company", removed, groupChat, wGroup],
          ["private task chat", member, taskChat, wTask],
          ["taken out of the Space", member, placeChat, wPlace],
          ["archived chat", member, archivedChat, wArchived],
        ] as const) {
          assert.strictEqual(
            yield* avalonStopRule({ orgId, personId: who, target: { chatId } }),
            "hidden",
            `${label} (chatId)`,
          );
          assert.strictEqual(
            yield* avalonStopRule({ orgId, personId: who, target: { wakeupId } }),
            "hidden",
            `${label} (wakeupId)`,
          );
          assert.deepStrictEqual(
            yield* errOf(stop.interrupt(as(who), { orgId, wakeupId })),
            missingRun,
            `${label} interrupt`,
          );
          assert.deepStrictEqual(
            yield* errOf(stop.stopAll(as(who), { chatId })),
            missingChat,
            `${label} stopAll`,
          );
        }
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "an interrupted stop-all run finalizing after Resume requeues unanswered events instead of marking them done",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const holdInterrupt = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const runner = yield* WakeupRunner.WakeupRunner;
          const stop = yield* AvalonStop.AvalonStop;
          yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));

          yield* queue.enqueue(event("after-resume-work"));
          const wakeup = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          yield* TestClock.adjust("20 seconds");
          yield* Deferred.await(entered);

          // Stop all agents: interrupt is sent, but held so the run hasn't settled yet.
          yield* stop.pause(owner, { orgId });
          // Owner clicks Resume BEFORE the interrupted run finishes finalizing.
          yield* stop.resume(owner, { orgId });
          // Now let the interrupted run wind down and finalize.
          yield* letGo(holdInterrupt);
          yield* Fiber.join(wakeup);

          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
            [{ state: "queued" }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`,
            [{ status: "released" }],
          );
        }).pipe(
          Effect.provide(harness({ entered, untilInterrupted: true, holdInterrupt })),
          provideDeterministicTestRuntime,
        );
      }),
  );

  it.effect(
    "after Stop-all and Resume, an interrupted wake-up settles replied events as done and requeues unanswered steered events unless it took a non-repeatable action",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const stop = yield* AvalonStop.AvalonStop;

        const claimWithClock = (wakeupId: AvalonWakeupId) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.scoped(
              queue.claim({ orgId, agentId, wakeupId, model: "fixture" }),
            ).pipe(Effect.forkChild);
            yield* TestClock.adjust("20 seconds");
            return yield* Fiber.join(fiber);
          });

        const ownerChat = AvalonChatId.make("owner-chat");
        const ownerPerson = AvalonPersonId.make("owner");
        const ownerMember = AvalonMemberId.make("owner-member");
        const createdAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
        yield* sql`INSERT OR IGNORE INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES (${ownerMember}, ${orgId}, ${ownerChat}, 'person', ${ownerPerson}, 'owner', ${createdAt})`;
        let seq = 10;
        const humanMessage = (id: string) =>
          Effect.gen(function* () {
            const messageId = AvalonMessageId.make(`msg-${id}`);
            seq += 1;
            yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
              VALUES (${messageId}, ${orgId}, ${ownerChat}, ${seq}, 'human', ${ownerPerson},
                ${ownerMember}, 'owner', 'text', ${id}, '[]', 'posted', ${createdAt})`;
            return (yield* queue.enqueue({
              ...event(id),
              _tag: "chat.message",
              provenance: { _tag: "human", personId: ownerPerson, memberId: ownerMember },
              chatId: ownerChat,
              messageId,
            })).event.eventId;
          });

        // 1. Wake-up replied to msg-1, then msg-2 was steered in unanswered before Stop-all -> Resume.
        const wake1 = AvalonWakeupId.make("wake-reply-and-steer");
        const e1 = yield* humanMessage("replied-first");
        const claim1 = yield* claimWithClock(wake1);
        assert.deepStrictEqual(
          claim1.map((row) => row.eventId),
          [e1],
        );
        yield* sql`UPDATE avalon_wakeups SET run_id = 'run-1'
          WHERE org_id = ${orgId} AND wakeup_id = ${wake1}`;
        const replyAt = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at, posting_wakeup_id)
          VALUES ('reply-1', ${orgId}, 'owner-chat', 99, 'system', 'owner', 'text', 'Done.', '[]',
            'posted', ${DateTime.formatIso(DateTime.makeUnsafe(replyAt))}, ${wake1})`;
        yield* sql`UPDATE avalon_events SET replied_at = ${replyAt}
          WHERE org_id = ${orgId} AND event_id = ${e1}`;

        const e2 = yield* humanMessage("steered-unanswered");
        const steered = yield* queue.steer({ orgId, agentId, wakeupId: wake1 });
        assert.deepStrictEqual(
          steered.map((row) => row.eventId),
          [e2],
        );

        yield* stop.pause(owner, { orgId });
        yield* stop.resume(owner, { orgId });
        yield* queue.finish({ orgId, wakeupId: wake1, status: "interrupted" });

        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`,
          [
            { event_id: e1, state: "done" },
            { event_id: e2, state: "queued" },
          ],
        );

        // 2. If the wake-up executed a non-repeatable external action, Stop-all -> Resume does NOT requeue.
        const wake2 = AvalonWakeupId.make("wake-acted-no-requeue");
        const claim2 = yield* claimWithClock(wake2);
        assert.deepStrictEqual(
          claim2.map((row) => row.eventId),
          [e2],
        );
        yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind, via, status)
          VALUES (${orgId}, 'op-non-repeat', ${replyAt}, 'mcp:c/book', 'change', 'agent',
            ${`turn:${wake2}`}, 'ok')`;
        yield* stop.pause(owner, { orgId });
        yield* stop.resume(owner, { orgId });
        yield* queue.finish({ orgId, wakeupId: wake2, status: "interrupted" });

        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId} AND event_id = ${e2}`,
          [{ state: "done" }],
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "stopAll, long-pause resume, and retirement settle expired mail-rule runs and GitHub PR review asks while keeping started counts",
    () =>
      Effect.gen(function* () {
        const stop = yield* AvalonStop.AvalonStop;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* seed;
        const now = yield* Clock.currentTimeMillis;
        const ownerChat = AvalonChatId.make("owner-chat");
        const ownerPerson = AvalonPersonId.make("owner");
        yield* sql`INSERT OR IGNORE INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('owner-member', ${orgId}, ${ownerChat}, 'person', ${ownerPerson}, 'owner',
            ${DateTime.formatIso(DateTime.makeUnsafe(now))})`;
        yield* sql`INSERT OR IGNORE INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('agent-member', ${orgId}, ${ownerChat}, 'agent', ${agentId}, 'member',
            ${DateTime.formatIso(DateTime.makeUnsafe(now))})`;
        yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = ${`${ownerPerson}:${agentId}`}
          WHERE org_id = ${orgId} AND chat_id = ${ownerChat}`;
        yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief,
            evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')
          ON CONFLICT (org_id) DO NOTHING`;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
            reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'mb-1', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth',
            'closed', 'active', ${now}, ${now}, NULL)`;
        const month = DateTime.formatIsoDate(DateTime.makeUnsafe(now)).slice(0, 7);
        yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
            agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap, month, fired,
            created_at, updated_at)
          VALUES (${orgId}, 'rule-1', 'mb-1', '{}', 'Check mail', ${agentId}, ${ownerChat},
            ${ownerPerson}, 'tap-1', 'sha-1', 'on', 30, ${month}, 4, ${now}, ${now})`;

        const addRuleWake = (id: string, arrivalId: string, eventId: string, queuedAt = now) =>
          Effect.gen(function* () {
            yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                received_at, queued_at, state, not_before, budget_deferred)
              VALUES (${eventId}, ${orgId}, ${agentId}, 'pulse', 'P1',
                ${JSON.stringify({ _tag: "pulse", orgId, agentId, chatId: ownerChat, rule: { ruleId: "rule-1", manual: false } })},
                ${queuedAt}, ${queuedAt}, 'queued', ${queuedAt}, 0)`;
            yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
                received_at, noticed_at, class, state, rule_id, rule_state, event_id, agent_id)
              VALUES (${orgId}, ${arrivalId}, 'mb-1', ${id}, ${queuedAt}, ${queuedAt}, 'other', 'looking',
                'rule-1', 'woke', ${eventId}, ${agentId})`;
            yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state, manual)
              VALUES (${orgId}, ${eventId}, ${arrivalId}, 'rule-1', 'woke', 0)`;
          });

        // 1. stopAll: unstarted mail-rule wake refunds fired; interrupted or launched-then-released
        //    wakes settle without refund; person-asked GitHub PR review marks unfinished and posts notice.
        yield* addRuleWake("m-unstarted", "arr-unstarted", "ev-rule-unstarted");
        yield* addRuleWake("m-started", "arr-started", "ev-rule-started");
        yield* addRuleWake("m-launched", "arr-launched", "ev-rule-launched");
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at, status, event_ids)
          VALUES ('w-int', ${orgId}, ${agentId}, 'test', ${now - 1000}, ${now - 500}, 'interrupted', '["ev-rule-started"]')`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, run_id, model, started_at, launched_at, ended_at, status, event_ids)
          VALUES ('w-rel-started', ${orgId}, ${agentId}, 'run-launched', 'test', ${now - 1000}, ${now - 800}, ${now - 500}, 'released', '["ev-rule-launched"]')`;
        yield* sql`UPDATE avalon_mail_rule_runs SET wakeup_id = 'w-int'
          WHERE org_id = ${orgId} AND event_id = 'ev-rule-started'`;
        yield* sql`UPDATE avalon_mail_rule_runs SET wakeup_id = 'w-rel-started'
          WHERE org_id = ${orgId} AND event_id = 'ev-rule-launched'`;

        const prKey = "review_ask:acme/app#42:deadbeef";
        yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
          VALUES (${orgId}, ${prKey}, 'acme/app', 42, ${agentId}, 'woke', ${now})`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, not_before, budget_deferred)
          VALUES ('ev-gh-stop', ${orgId}, ${agentId}, 'github', 'P1',
            ${JSON.stringify({
              _tag: "github",
              orgId,
              agentId,
              chatId: ownerChat,
              repo: "acme/app",
              askedBy: ownerPerson,
              trigger: {
                key: prKey,
                item: "pull",
                kind: "review_request",
                number: 42,
                inside: true,
                title: "Fix thing",
                author: "dev",
                url: "https://github.com/acme/app/pull/42",
                pull: { headSha: "deadbeef" },
              },
            })},
            ${now}, ${now}, 'queued', ${now}, 0)`;

        yield* stop.stopAll(owner, { chatId: ownerChat });

        const [unstartedRun] = yield* sql<{
          outcome: string | null;
          holdReason: string | null;
          settledAt: number | null;
        }>`SELECT outcome, hold_reason AS "holdReason", settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-unstarted'`;
        assert.strictEqual(unstartedRun?.outcome, "held");
        assert.strictEqual(unstartedRun?.holdReason, "paused");
        assert.isNotNull(unstartedRun?.settledAt);
        const [unstartedArr] = yield* sql<{ ruleState: string | null; holdReason: string | null }>`
          SELECT rule_state AS "ruleState", rule_hold_reason AS "holdReason"
          FROM avalon_arrivals WHERE org_id = ${orgId} AND arrival_id = 'arr-unstarted'`;
        assert.strictEqual(unstartedArr?.ruleState, "held_paused");
        assert.strictEqual(unstartedArr?.holdReason, "paused");

        const [startedRun] = yield* sql<{ outcome: string | null; settledAt: number | null }>`
          SELECT outcome, settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-started'`;
        assert.strictEqual(startedRun?.outcome, "nothing");
        assert.isNotNull(startedRun?.settledAt);
        const [launchedRun] = yield* sql<{ outcome: string | null; settledAt: number | null }>`
          SELECT outcome, settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-launched'`;
        assert.strictEqual(launchedRun?.outcome, "nothing");
        assert.isNotNull(launchedRun?.settledAt);
        // Only the unstarted wake refunded (4 -> 3).
        const [ruleAfterStop] = yield* sql<{ fired: number }>`SELECT fired FROM avalon_mail_rules
          WHERE org_id = ${orgId} AND rule_id = 'rule-1'`;
        assert.strictEqual(ruleAfterStop?.fired, 3);

        const [ghStop] = yield* sql<{ outcome: string }>`SELECT outcome FROM avalon_github_handled
          WHERE org_id = ${orgId} AND trigger_key = ${prKey}`;
        assert.strictEqual(ghStop?.outcome, "unfinished");
        const stopNotices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${ownerChat} AND body LIKE '%acme/app#42%'`;
        assert.lengthOf(stopNotices, 1);

        // 2. Long-pause resume (>24h): expires unstarted mail-rule wake (refunds fired), settles a
        //    launched-then-released wake without refunding, and notifies on outsider PR review.
        yield* addRuleWake("m-resume", "arr-resume", "ev-rule-resume", now);
        yield* addRuleWake("m-resume-started", "arr-resume-started", "ev-rule-resume-started", now);
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, run_id, model, started_at, launched_at, ended_at, status, event_ids)
          VALUES ('w-resume-started', ${orgId}, ${agentId}, 'run-resume-started', 'test', ${now - 1000}, ${now - 800}, ${now - 500}, 'released', '["ev-rule-resume-started"]')`;
        yield* sql`UPDATE avalon_mail_rule_runs SET wakeup_id = 'w-resume-started'
          WHERE org_id = ${orgId} AND event_id = 'ev-rule-resume-started'`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, not_before, budget_deferred)
          VALUES ('ev-gh-resume', ${orgId}, ${agentId}, 'github', 'P1',
            ${JSON.stringify({
              _tag: "github",
              orgId,
              agentId,
              repo: "acme/app",
              trigger: {
                key: "pr:acme/app#99:abc1234",
                item: "pull",
                kind: "review",
                number: 99,
                inside: false,
                title: "Outside PR",
                author: "outsider",
                url: "https://github.com/acme/app/pull/99",
                pull: { headSha: "abc1234" },
              },
            })},
            ${now}, ${now}, 'queued', ${now}, 0)`;
        yield* stop.pause(owner, { orgId });
        yield* TestClock.adjust("25 hours");
        yield* stop.resume(owner, { orgId });

        const [resumeRun] = yield* sql<{
          outcome: string | null;
          holdReason: string | null;
          settledAt: number | null;
        }>`SELECT outcome, hold_reason AS "holdReason", settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-resume'`;
        assert.strictEqual(resumeRun?.outcome, "held");
        assert.strictEqual(resumeRun?.holdReason, "paused");
        assert.isNotNull(resumeRun?.settledAt);
        const [resumeStartedRun] = yield* sql<{
          outcome: string | null;
          settledAt: number | null;
        }>`SELECT outcome, settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-resume-started'`;
        assert.strictEqual(resumeStartedRun?.outcome, "nothing");
        assert.isNotNull(resumeStartedRun?.settledAt);
        const [ruleAfterResume] = yield* sql<{ fired: number }>`SELECT fired FROM avalon_mail_rules
          WHERE org_id = ${orgId} AND rule_id = 'rule-1'`;
        assert.strictEqual(ruleAfterResume?.fired, 2);
        const resumeNotices = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${ownerChat} AND body LIKE '%acme/app#99%'`;
        assert.lengthOf(resumeNotices, 1);

        // 3. Retirement.retire settles expired GitHub asks & keeps destination_unavailable for unstarted mail rules
        //    without refunding a started mail-rule wake.
        const retNow = yield* Clock.currentTimeMillis;
        yield* addRuleWake("m-ret-u", "arr-ret-u", "ev-rule-ret-u", retNow);
        yield* addRuleWake("m-ret-s", "arr-ret-s", "ev-rule-ret-s", retNow);
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at, status, event_ids)
          VALUES ('w-ret-s', ${orgId}, ${agentId}, 'test', ${retNow - 1000}, ${retNow - 500}, 'interrupted', '["ev-rule-ret-s"]')`;
        yield* sql`UPDATE avalon_mail_rule_runs SET wakeup_id = 'w-ret-s'
          WHERE org_id = ${orgId} AND event_id = 'ev-rule-ret-s'`;
        const retPrKey = "review_ask:acme/app#77:cafebabe";
        yield* sql`INSERT INTO avalon_github_handled (org_id, trigger_key, repo, number, agent_id, outcome, at)
          VALUES (${orgId}, ${retPrKey}, 'acme/app', 77, ${agentId}, 'woke', ${retNow})`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, not_before, budget_deferred)
          VALUES ('ev-gh-ret', ${orgId}, ${agentId}, 'github', 'P1',
            ${JSON.stringify({
              _tag: "github",
              orgId,
              agentId,
              chatId: ownerChat,
              repo: "acme/app",
              askedBy: ownerPerson,
              trigger: {
                key: retPrKey,
                item: "pull",
                kind: "review_request",
                number: 77,
                inside: true,
                title: "Retire PR",
                author: "dev",
                url: "https://github.com/acme/app/pull/77",
                pull: { headSha: "cafebabe" },
              },
            })},
            ${retNow}, ${retNow}, 'queued', ${retNow}, 0)`;
        yield* Retirement.retire(
          {
            orgId,
            agentId,
            retiredAt: DateTime.formatIso(DateTime.makeUnsafe(retNow)),
            now: retNow,
          },
          {
            dismissArrival: () => Effect.void,
            closeReplaced: () => Effect.succeed(undefined as never),
            notice: () => Effect.succeed(undefined as never),
          },
        );
        const [retUnstarted] = yield* sql<{ holdReason: string | null; settledAt: number | null }>`
          SELECT hold_reason AS "holdReason", settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-ret-u'`;
        assert.strictEqual(retUnstarted?.holdReason, "destination_unavailable");
        assert.isNotNull(retUnstarted?.settledAt);
        const [retStarted] = yield* sql<{ outcome: string | null; settledAt: number | null }>`
          SELECT outcome, settled_at AS "settledAt"
          FROM avalon_mail_rule_runs WHERE org_id = ${orgId} AND event_id = 'ev-rule-ret-s'`;
        assert.strictEqual(retStarted?.outcome, "nothing");
        assert.isNotNull(retStarted?.settledAt);
        const [ruleAfterRet] = yield* sql<{ fired: number }>`SELECT fired FROM avalon_mail_rules
          WHERE org_id = ${orgId} AND rule_id = 'rule-1'`;
        assert.strictEqual(ruleAfterRet?.fired, 1);
        const [ghRet] = yield* sql<{ outcome: string }>`SELECT outcome FROM avalon_github_handled
          WHERE org_id = ${orgId} AND trigger_key = ${retPrKey}`;
        assert.strictEqual(ghRet?.outcome, "unfinished");
        // expireAgent on a queued event also settles.
        yield* queue.expireAgent(orgId, agentId);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );
});
