import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonWakeupId,
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  CommandId,
  EventId,
  MessageId,
  ThreadId,
  ProviderTurnId,
  ProjectId,
  type RunId,
  RuntimeRequestId,
  TurnItemId,
  ProviderThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as ReplyBridge from "../reply/AvalonReplyBridge.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import * as Memory from "../memory/Memory.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as AvalonStop from "./AvalonStop.ts";
import { SHARED_THREAD_PREFIX } from "./Audience.ts";
import { markOutside, outsideRead } from "./OutsideContent.ts";
import { outsideWorkRefusal } from "./outsideWork.ts";
import * as TaskWake from "./TaskWake.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { AvalonSessionContext } from "./turn/sessionContext.ts";
import { Scheduler } from "../../scheduling/Scheduler.ts";
import * as RunningSpend from "../host/runningSpend.ts";
import { WARM_SESSION_MS, AvalonBoot } from "./sessionCarry.ts";
import { type ProviderAdapterTurnInput } from "@t3tools/provider-core/server/ProviderAdapter";
import { SESSION_CHANGES_CAP, type AvalonLeadPromptInput } from "./LeadPrompt.ts";
import * as ProviderRuntimeRecovery from "../../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as RestartContinuation from "../../orchestration-v2/RestartContinuation.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as DateTime from "effect/DateTime";
import { AVALON_MAX_CONSECUTIVE_REFUSALS } from "./refusalLoop.ts";
import * as DelegatedTaskQuestionReactor from "../../orchestration-v2/DelegatedTaskQuestionReactor.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import {
  laneMessage,
  ownerSays,
  run,
  seedCarry,
  seedDirectChats,
  harborviewChanged,
  wake,
  seed,
  orgId,
  agentId,
  event,
  selection,
  toolCall,
} from "./WakeupRunner.testkit.ts";
import {
  ProviderAdapterSteerDeclinedError,
  ProviderAdapterSteerRunError,
} from "@t3tools/provider-core/server/ProviderAdapter";
import {
  provideDeterministicTestRuntime,
  harness,
  harnessWith,
  decodeEvent,
  decodeDeltaStats,
  resolveAgent,
  taskNotice,
  sessions,
  privateRequest,
  chatLayers,
  readCarryHook,
  presentFixtureSession,
  carryHarness,
  OLD_RULE,
  seedCarryRoom,
  carryRows,
  carryProjection,
  carriedSend,
  forkEvent,
} from "./WakeupRunner.suite.testkit.ts";

const QUESTION_ENDS = [
  "the owner answers it there",
  "someone answered it first",
  "its task ended first",
] as const;

describe("WakeupRunner (recovery)", () => {
  it.effect.each([
    "standing",
    "edited",
    "deleted",
    "other_chat",
    "marked (old rule)",
    "compacted",
  ] as const)(
    "a confined transcript finishes when its safe briefing no longer proves it: %s",
    (reason) => {
      let current = "Invented team briefing";
      let mark: Effect.Effect<void> = Effect.void;
      return Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        if (reason === "deleted")
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES ('room-earlier', ${orgId}, 'room', 1, 'human', 'zoya', 'room-zoya', 'member',
              'text', 'SECRET-ROOM-DELETE-881', '[]', 'posted', '2026-11-08T00:00:00.000Z')`;
        yield* wake("tidewater-first", "room");
        if (reason === "marked (old rule)") {
          mark = Effect.gen(function* () {
            const [active] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
              FROM avalon_wakeups WHERE status = 'running' LIMIT 1`;
            yield* markOutside({ orgId, wakeupId: active!.wakeupId }, "file");
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
          yield* wake("tidewater-marked", "room");
          assert.include((yield* carryRows).at(-1), { sent: "carried" });
          assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_session_seen`, []);
          mark = Effect.void;
        }
        if (reason === "compacted") assert.strictEqual((yield* carryRows)[0]?.compacted, 1);
        if (reason === "standing") current = "Different audience-safe briefing";
        if (reason === "edited")
          yield* sql`UPDATE avalon_messages SET edited_at = '2026-11-29', change_seq = 9 WHERE message_id = 'tidewater-first'`;
        if (reason === "deleted")
          yield* sql`UPDATE avalon_messages SET status = 'deleted', body = '', deleted_at = '2026-11-29'
            WHERE message_id = 'room-earlier'`;
        if (reason === "other_chat")
          yield* sql`UPDATE avalon_events SET json = json_set(json, '$.origin.chatId', 'other-direct') WHERE event_id = 'tidewater-first'`;
        yield* wake("tidewater-second", "room");
        assert.include((yield* carryRows).at(-1), {
          sent: "fresh",
          reason:
            reason === "edited" || reason === "compacted"
              ? "standing"
              : reason === "deleted"
                ? "chat"
                : reason === "marked (old rule)"
                  ? "marked"
                  : reason,
        });
      }).pipe(
        Effect.provide(
          carryHarness({
            standingParts: () => [current],
            ...(reason === "compacted" ? { compactsOn: 1 } : {}),
            ...(reason === "marked (old rule)" ? { settings: OLD_RULE } : {}),
            beforeTurn: () => mark,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["warm large", 10_000, 0, "carried", null],
    ["cold large", 10_000, WARM_SESSION_MS + 1, "fresh", "cold_large"],
    ["cold small", 530, WARM_SESSION_MS + 1, "carried", null],
  ] as const)(
    "confined carry has no compaction or refill: %s",
    ([_name, tokens, gap, sent, reason]) =>
      Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        yield* wake("tidewater-first", "room");
        yield* sql`UPDATE avalon_wakeups SET context_tokens = ${tokens},
        cache_measurement = '{"read":500,"written":0}' WHERE org_id = ${orgId}`;
        if (gap !== 0) yield* TestClock.adjust(gap);
        yield* wake("tidewater-second", "room");
        assert.include((yield* carryRows).at(-1), { sent, reason });
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect("a restart and three-hour gap continue a small session", () => {
    let current: AvalonSessionContext["Service"] | undefined;
    return Effect.gen(function* () {
      current = yield* AvalonSessionContext;
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* TestClock.adjust("5 minutes");
      yield* wake("tidewater-second");
      const [, beforeRestart] = yield* carryRows;
      assert.strictEqual(beforeRestart?.sent, "carried");
      yield* Effect.gen(function* () {
        current = yield* AvalonSessionContext;
        yield* TestClock.adjust("3 hours");
        yield* wake("tidewater-after-restart");
        yield* TestClock.adjust("5 minutes");
        yield* wake("tidewater-after-boot");
      }).pipe(
        Effect.provide(
          Layer.fresh(WakeupRunner.layer).pipe(
            Layer.provideMerge(
              Layer.merge(
                Layer.fresh(AvalonSessionContext.layer).pipe(Layer.provide(presentFixtureSession)),
                Layer.succeed(AvalonBoot, "new-boot"),
              ),
            ),
          ),
        ),
      );
      const [, , afterRestart, afterBoot] = yield* carryRows;
      assert.include(afterRestart, { reason: null, sent: "carried" });
      assert.include(afterBoot, { reason: null, sent: "carried" });
      assert.deepStrictEqual(yield* sessions(), [1, 1, 1, 1]);
    }).pipe(
      Effect.provide(
        carryHarness({
          settings: { avalonSessionCarry: true, avalonSessionFork: true },
          beforeTurn: ({ threadId }) => readCarryHook(threadId, current).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("a released carried turn with a failed cursor capture ends the session", () => {
    const started = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
      yield* wake("tidewater-first");
      const [first] = yield* carryRows;
      assert.strictEqual(first?.captured, 1);
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
        yield* ownerSays("tidewater-capture", "direct"),
      );
      const active = yield* run();
      yield* Deferred.await(started);
      const [, carrying] = yield* carryRows;
      assert.strictEqual(carrying?.reason, null);
      assert.strictEqual(carrying?.sent, "carried");
      const threads = yield* ThreadManagement.ThreadManagementService;
      const projection = yield* carryProjection;
      yield* threads
        .streamStoredEventsFrom({
          threadId: carrying!.threadId,
          afterSequence: 0,
          eventType: "provider-turn.updated",
        })
        .pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" &&
              event.payload.ordinal === 2 &&
              event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      yield* sql`WITH RECURSIVE held(seq) AS (
        SELECT 100 UNION ALL SELECT seq + 1 FROM held WHERE seq < ${100 + SESSION_CHANGES_CAP * 4}
      )
      INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
        author_thread_id, author_owner_person_id, author_member_id, source_wakeup_id,
        posting_wakeup_id, author_role, kind, body, mentions_json, status, created_at)
      SELECT 'held-' || seq, ${orgId}, 'direct', seq, 'agent', ${agentId}, ${carrying!.threadId},
        'owner', 'direct-lead', ${carrying!.wakeupId}, ${carrying!.wakeupId}, 'member', 'text',
        'Invented', '[]', 'posted', '2026-11-26' FROM held`;
      yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by) VALUES (${orgId}, 1, 1000, 'owner')`;
      yield* threads.interruptThread({
        projectId: projection.thread.projectId,
        threadId: carrying!.threadId,
        runId: projection.runs.at(-1)!.id,
        commandId: CommandId.make("fixture-pause"),
      });
      yield* Fiber.join(active);
      const [, released] = yield* carryRows;
      assert.strictEqual(released?.status, "released");
      assert.strictEqual(released?.captured, 0);
      yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL WHERE org_id = ${orgId}`;
      yield* TestClock.adjust(AvalonStop.PAUSE_POLL_INTERVAL_MS);
      yield* wake("tidewater-after-release");
      const [, , next] = yield* carryRows;
      assert.strictEqual(next?.reason, "ended");
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
    }).pipe(
      Effect.provide(
        carryHarness({
          untilInterrupted: (ordinal) => ordinal === 2,
          beforeTurn: (input) =>
            input.runOrdinal === 2
              ? readCarryHook(input.threadId).pipe(
                  Effect.andThen(Deferred.succeed(started, undefined)),
                  Effect.asVoid,
                )
              : Effect.void,
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "a carried beside delta lost across boots counts as missed when recovery completes",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        yield* wake("tidewater-carried");
        const [, sent] = yield* carryRows;
        assert.strictEqual(sent?.sent, "carried");
        assert.strictEqual(sent?.missed, 0);
        assert.isTrue((yield* decodeDeltaStats(sent?.delta)).beside);
        // The provider completion survived the crash, but the wake-up had not been captured.
        yield* sql`UPDATE avalon_wakeups SET status = 'running', settled_at = NULL,
        carry_json = json_set(carry_json, '$.cursorCaptured', json('false'))
        WHERE wakeup_id = ${sent!.wakeupId}`;
        yield* Effect.gen(function* () {
          const recovered = yield* WakeupRunner.WakeupRunner;
          yield* recovered.recover;
        }).pipe(
          Effect.provide(
            Layer.fresh(WakeupRunner.layer).pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.fresh(AvalonSessionContext.layer),
                  Layer.succeed(AvalonBoot, "new-boot"),
                ),
              ),
            ),
          ),
        );
        const [, completed] = yield* carryRows;
        assert.strictEqual(completed?.status, "completed");
        assert.strictEqual(completed?.missed, 1);
      }).pipe(
        Effect.provide(
          carryHarness(
            {
              beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
            },
            "old-boot",
          ),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect("the runner's context is the one the Claude hook reads", () => {
    const received: string[] = [];
    const beforeTurn = (input: ProviderAdapterTurnInput) =>
      input.runOrdinal === 1
        ? Effect.void
        : readCarryHook(input.threadId).pipe(
            Effect.tap((text) => Effect.sync(() => received.push(text))),
          );
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      assert.include(received[0], "Harborview Cold Storage");
      assert.strictEqual((yield* carryRows).at(-1)?.missed, 0);
    }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
  });

  it.effect("a live provider without a beside-message hook carries its delta inline", () =>
    Effect.gen(function* () {
      const sql = yield* seedCarry;
      const models = JSON.stringify({ ...selection, instanceId: "codex" });
      yield* sql`UPDATE avalon_leads SET models_json = ${models} WHERE org_id = ${orgId}`;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-second");
      const sent = carriedSend(yield* carryProjection);
      assert.include((yield* carryRows).at(-1), { sent: "carried", missed: 0 });
      assert.notStrictEqual(sent.run.freshContext, true);
      assert.include(sent.text, "Harborview Cold Storage");
      assert.deepStrictEqual(yield* sessions(), [1, 1]);
    }).pipe(Effect.provide(carryHarness({ claude: false })), provideDeterministicTestRuntime),
  );

  it.effect.each(["shared", "co_owner", "owner_first_elsewhere", "codex"] as const)(
    "a %s turn never sends a private delta when changes are unavailable",
    (seat) => {
      let rules = "Invented standing";
      const context: string[] = [];
      const beforeTurn = ({ threadId }: ProviderAdapterTurnInput) =>
        readCarryHook(threadId).pipe(Effect.tap((text) => Effect.sync(() => context.push(text))));
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        if (seat === "codex") {
          const models = JSON.stringify({ ...selection, instanceId: "codex" });
          yield* sql`UPDATE avalon_leads SET models_json = ${models} WHERE org_id = ${orgId}`;
        }
        yield* wake("tidewater-first");
        rules = "Private dispatch rule";
        if (seat === "shared" || seat === "co_owner") {
          const person = seat === "shared" ? "zoya" : "meera";
          yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('other-member', ${orgId}, 'other-direct', 'person', ${person}, 'member', '2026-11-26')`;
        }
        yield* sql`DROP TABLE avalon_doc_comments`;
        yield* wake("tidewater-second", seat === "codex" ? "direct" : "other-direct");
        const sent = carriedSend(yield* carryProjection);
        const [first, row] = yield* carryRows;
        if (seat !== "codex") {
          assert.notStrictEqual(row?.threadId, first?.threadId);
        } else {
          assert.isTrue(sent.run.freshContext);
        }
        assert.strictEqual(sent.text, "Wake up");
        assert.notInclude(context.at(-1), "Private dispatch rule");
        assert.isNull(row?.delta);
        assert.strictEqual(row?.sent, "fresh");
        assert.strictEqual(
          row?.reason,
          seat === "codex"
            ? "changes"
            : seat === "shared" || seat === "owner_first_elsewhere"
              ? "ended"
              : "thread",
        );
        assert.strictEqual(
          row?.lane,
          seat === "codex" || seat === "owner_first_elsewhere" ? "owner" : seat,
        );
        if (seat === "shared") {
          rules = "Changed private dispatch rule";
          yield* wake("tidewater-third", "other-direct");
          assert.include((yield* carryRows).at(-1), { sent: "carried", delta: null });
          const carried = carriedSend(yield* carryProjection).text;
          assert.notInclude(carried, "Private dispatch rule");
          assert.notInclude(carried, "Changed private dispatch rule");
          assert.notInclude(carried, "# Standing rules changed since your previous turn");
        }
      }).pipe(
        Effect.provide(
          carryHarness({
            claude: seat !== "codex",
            standingRules: () => rules,
            beforeTurn,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a carried turn with an unread hook starts fresh on the next turn", () =>
    Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      yield* harborviewChanged();
      yield* wake("tidewater-unread");
      const context = yield* AvalonSessionContext;
      const [first] = yield* carryRows;
      // What a compaction in the middle of a carried turn sends the session again.
      assert.strictEqual(context.forThread(first!.threadId)?.standing, "Tidewater standing");
      yield* wake("tidewater-next");
      assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
      const [, unread, next] = yield* carryRows;
      assert.strictEqual(unread?.missed, 1);
      assert.strictEqual(next?.reason, "missed");
      assert.isUndefined(context.forThread(next!.threadId)?.delta);
      // A fresh turn's prompt already briefs it; a compaction later in that turn sends it again.
      assert.deepStrictEqual(context.forThread(next!.threadId), {
        standing: "Tidewater standing",
        briefed: true,
      });
    }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );

  it.effect(
    "a carried turn that rewrites its context is marked missed and the next starts fresh",
    () =>
      Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* wake("tidewater-miss");
        yield* wake("tidewater-next");
        assert.deepStrictEqual(yield* sessions(), [1, 1, 2]);
        const [, missed, next] = yield* carryRows;
        assert.strictEqual(missed?.sent, "carried");
        assert.strictEqual(missed?.missed, 1);
        assert.strictEqual(next?.reason, "missed");
      }).pipe(
        Effect.provide(
          carryHarness({
            beforeTurn: (input) => readCarryHook(input.threadId).pipe(Effect.asVoid),
            cacheWrites: new Map([[2, 16]]),
          }),
        ),
        provideDeterministicTestRuntime,
      ),
  );

  it.effect(
    "after a compaction the next turn re-sends the full prompt with the change list in the same session",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        yield* wake("tidewater-compacted");
        const [first] = yield* carryRows;
        yield* sql`INSERT INTO avalon_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
          VALUES (${orgId}, ${first!.wakeupId}, 1)`;
        yield* harborviewChanged();
        yield* wake("tidewater-refill");
        const [previous, next] = yield* carryRows;
        assert.strictEqual(previous?.compacted, 1);
        assert.strictEqual(next?.sent, "refill");
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        assert.isTrue(yield* turnSensitive(orgId, next!.wakeupId));
        const { run, text } = carriedSend(yield* carryProjection);
        assert.notStrictEqual(run.freshContext, true);
        assert.match(text!, /^Wake up\n\n/);
        assert.include(text, "Harborview Cold Storage");
        assert.notInclude(text, "This turn continues your session");
      }).pipe(Effect.provide(carryHarness({ compactsOn: 1 })), provideDeterministicTestRuntime),
  );

  it.effect("a finished task taken in the same session gets its change list in the steer", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seedCarry;
        yield* wake("tidewater-first");
        yield* harborviewChanged();
        const first = yield* carryProjection;
        const task = yield* taskNotice(first.thread.id, first.runs[0]!, "tidewater");
        const { run: notice, message } = yield* task.dispatch;
        yield* (yield* TaskWake.make).enqueue(message);
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(yield* ownerSays("tidewater-task-question", "direct"));
        const threads = yield* ThreadManagement.ThreadManagementService;
        yield* threads
          .streamStoredEventsFrom({
            threadId: first.thread.id,
            afterSequence: 0,
            eventType: "provider-turn.updated",
          })
          .pipe(
            Stream.filter(
              ({ event }) =>
                event.type === "provider-turn.updated" &&
                event.payload.ordinal === notice.ordinal &&
                event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
          );
        const active = yield* run();
        yield* Deferred.succeed(held, undefined);
        yield* Fiber.join(active);
        const result = yield* carryProjection;
        assert.deepStrictEqual(yield* sessions(), [1, 1]);
        const row = (yield* carryRows).at(-1);
        const steer = result.messages.find(
          (message) => message.id === AvalonIdentity.steerMessageId(row!.wakeupId, 1),
        );
        assert.strictEqual(steer?.runId, notice.id);
        const sent = steer?.text;
        assert.match(sent!, /^Tidewater message/);
        assert.include(sent, "Harborview Cold Storage");
        assert.strictEqual(row?.sent, "carried");
        assert.strictEqual(row?.missed, 0);
      }).pipe(
        Effect.provide(
          carryHarness({
            holdRunning: (ordinal) => (ordinal === 2 ? held : undefined),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a person's Stop before prompt submit records no miss and ends carry", () => {
    const started = Deferred.makeUnsafe<void>();
    const misses: unknown[] = [];
    return Effect.gen(function* () {
      yield* seedCarry;
      yield* wake("tidewater-first");
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue(yield* ownerSays("tidewater-stop", "direct"));
      const active = yield* run();
      yield* Deferred.await(started);
      const [, row] = yield* carryRows;
      const stop = yield* AvalonStop.AvalonStop;
      yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
      const threads = yield* ThreadManagement.ThreadManagementService;
      yield* threads
        .streamStoredEventsFrom({
          threadId: row!.threadId,
          afterSequence: 0,
          eventType: "provider-turn.updated",
        })
        .pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" &&
              event.payload.ordinal === 2 &&
              event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      assert.deepStrictEqual(
        yield* stop.interrupt([{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }], {
          orgId,
          wakeupId: row!.wakeupId,
        }),
        { interrupted: true },
      );
      yield* Fiber.join(active);
      const [, stopped] = yield* carryRows;
      assert.strictEqual(stopped?.sent, "carried");
      assert.strictEqual(stopped?.status, "interrupted");
      assert.strictEqual(stopped?.missed, 0);
      assert.isEmpty(misses);
      assert.isUndefined((yield* AvalonSessionContext).forThread(row!.threadId)?.delta);
      yield* wake("tidewater-next");
      assert.include((yield* carryRows).at(-1), { reason: "ended", endedDetail: "stopped" });
      assert.isTrue(carriedSend(yield* carryProjection).run.freshContext);
    }).pipe(
      Effect.provide(
        Layer.merge(
          carryHarness({
            untilInterrupted: (ordinal) => ordinal === 2,
            beforeTurn: (input) =>
              input.runOrdinal === 2
                ? Deferred.succeed(started, undefined).pipe(Effect.asVoid)
                : Effect.void,
          }),
          Logger.layer([
            Logger.make(({ message }) => {
              if (Array.isArray(message) && message[0] === "Avalon carried turn context not read")
                misses.push(message[1]);
            }),
          ]),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("backs off a cross-process busy claim on TestClock instead of spinning", () =>
    Effect.gen(function* () {
      yield* seed;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(event("blocker"));
      yield* TestClock.adjust("20 seconds");
      yield* Effect.scoped(
        queue.claim({ orgId, agentId, wakeupId: AvalonWakeupId.make("blocker"), model: "test" }),
      );
      yield* queue.enqueue(event("waiting"));
      const fiber = yield* run();
      // The claim waits for the other turn, looking again every few seconds, never spinning.
      yield* TestClock.adjust("12 seconds");
      assert.isUndefined(fiber.pollUnsafe());
      assert.strictEqual((yield* sql`SELECT * FROM avalon_wakeups`).length, 1);
      yield* queue.finish({ orgId, wakeupId: AvalonWakeupId.make("blocker"), status: "completed" });
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
        { state: "done" },
        { state: "done" },
      ]);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("marks a quiet notice run and clears the mark when it finishes", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      const work = yield* Queue.unbounded<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("quiet-notice"));
        const fiber = yield* run();
        const [wake] = yield* sql<{ threadId: ThreadId }>`
          SELECT thread_id AS "threadId" FROM avalon_wakeups`;
        yield* toolCall(work, wake!.threadId);
        const lastActivity = yield* Clock.currentTimeMillis;
        yield* TestClock.adjust("15 minutes");
        assert.deepStrictEqual(
          yield* sql`SELECT status, quiet_since FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "running", quiet_since: lastActivity }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT type FROM avalon_widgets WHERE org_id = ${orgId}`,
          [],
        );
        yield* TestClock.adjust("4 minutes");
        yield* toolCall(work, wake!.threadId);
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(
          yield* sql`SELECT status, quiet_since FROM avalon_wakeups WHERE org_id = ${orgId}`,
          [{ status: "completed", quiet_since: null }],
        );
      }).pipe(Effect.provide(harness({ holdRunning, work })));
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "stops a run stuck on failing tool calls and frees the agent; a success in between resets the count",
    () =>
      Effect.gen(function* () {
        const domainEvents = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("refused-loop"));
          const fiber = yield* run();
          const [wake] = yield* sql<{ threadId: string }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId}`;
          const threadId = ThreadId.make(wake!.threadId);
          let calls = 0;
          const tool = (status: "failed" | "completed", repeats = 1) =>
            Effect.gen(function* () {
              for (let index = 0; index < repeats; index++) {
                const now = yield* DateTime.now;
                const id = TurnItemId.make(`refused-${++calls}`);
                // A provider updates an item more than once; each call counts once.
                for (const update of [1, 2])
                  yield* Queue.offer(domainEvents, {
                    id: EventId.make(`${id}-${update}`),
                    threadId,
                    occurredAt: now,
                    type: "turn-item.updated",
                    payload: {
                      id,
                      threadId,
                      runId: null,
                      nodeId: null,
                      providerThreadId: null,
                      providerTurnId: null,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: 100 + calls,
                      status,
                      title: null,
                      startedAt: now,
                      completedAt: now,
                      updatedAt: now,
                      type: "dynamic_tool",
                      toolName: "avalon_send",
                      input: {},
                    },
                  });
              }
              yield* TestClock.adjust("1 second");
            });
          yield* tool("failed", AVALON_MAX_CONSECUTIVE_REFUSALS - 1);
          yield* tool("completed");
          yield* tool("failed", AVALON_MAX_CONSECUTIVE_REFUSALS - 1);
          assert.isUndefined(fiber.pollUnsafe(), "a success between keeps normal work running");
          yield* tool("failed");
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE org_id = ${orgId}`,
            [{ status: "interrupted" }],
          );
          // Settled, not requeued: the loop doesn't start again on the next wake-up.
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'refused-loop'`,
            [{ state: "done" }],
          );
        }).pipe(Effect.provide(harness({ untilInterrupted: true, domainEvents })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["mark", "clear"] as const)(
    "finishes when the advisory quiet %s write fails",
    (write) =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const work = yield* Queue.unbounded<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(event("quiet-write-failure"));
          const fiber = yield* run();
          const [wakeup] = yield* sql<{ threadId: string }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups WHERE org_id = ${orgId}`;
          const threadId = ThreadId.make(wakeup!.threadId);
          yield* toolCall(work, threadId);
          if (write === "clear") yield* TestClock.adjust("15 minutes");
          yield* sql`CREATE TEMP TRIGGER reject_quiet_write BEFORE UPDATE OF quiet_since ON avalon_wakeups
            WHEN NEW.quiet_since IS ${sql.literal(write === "mark" ? "NOT NULL" : "NULL")}
            BEGIN SELECT RAISE(ABORT, 'fixture quiet write failed'); END`;
          if (write === "mark") yield* TestClock.adjust("15 minutes");
          assert.isUndefined(fiber.pollUnsafe());
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            yield* sql`SELECT status, quiet_since IS NOT NULL AS marked FROM avalon_wakeups
              WHERE org_id = ${orgId}`,
            [{ status: "completed", marked: write === "clear" ? 1 : 0 }],
          );
          yield* sql`DROP TRIGGER reject_quiet_write`;
        }).pipe(Effect.provide(harness({ holdRunning, work })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["interrupted", "cancelled"] as const)(
    "keeps an unanswered human message when the previous run is %s at recovery",
    (status) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* queue.enqueue(event("machine"));
        yield* Fiber.join(yield* run());
        for (const id of ["answered", "waiting"]) yield* queue.enqueue(yield* ownerSays(id));
        // The runtime reconciled the interrupted run before Avalon recovered its claim.
        yield* sql`UPDATE orchestration_v2_projection_runs SET status = ${status},
        payload_json = json_set(payload_json, '$.status', ${status})`;
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, settled_at = NULL`;
        yield* sql`UPDATE avalon_events SET state = 'claimed',
        wakeup_id = (SELECT wakeup_id FROM avalon_wakeups WHERE org_id = ${orgId}),
        replied_at = CASE WHEN event_id = 'answered' THEN 1 ELSE NULL END`;
        yield* TestClock.adjust("25 hours");
        const recovery = yield* WakeupRunner.WakeupRunner;
        yield* recovery.recover;
        yield* recovery.recover;
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, attempts FROM avalon_events ORDER BY event_id`,
          [
            { event_id: "answered", state: "done", attempts: 0 },
            {
              event_id: "machine",
              state: status === "cancelled" ? "queued" : "done",
              attempts: status === "cancelled" ? 1 : 0,
            },
            { event_id: "waiting", state: "queued", attempts: 0 },
          ],
        );
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["projection", "decode"] as const)(
    "finalizes recovery after a %s failure instead of retrying forever",
    (failure) =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("recovery-failure"));
        yield* Fiber.join(yield* run());
        yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL`;
        yield* sql`UPDATE avalon_events SET state = 'claimed'`;
        if (failure === "decode") yield* sql`UPDATE avalon_wakeups SET run_id = ''`;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const runner = yield* WakeupRunner.WakeupRunner.pipe(
          Effect.provide(Layer.fresh(WakeupRunner.layer)),
          Effect.provideService(ThreadManagement.ThreadManagementService, {
            ...threads,
            getThreadRecords: () => Effect.die("projection unavailable"),
          }),
        );
        yield* runner.recover;
        yield* runner.recover;
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
          { status: "failed" },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 1 },
        ]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("wakes another lead while the first has a held queued run", () =>
    Effect.gen(function* () {
      yield* seed;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const sql = yield* SqlClient.SqlClient;
      yield* queue.enqueue(event("first"));
      yield* Fiber.join(yield* run());
      const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
      const threadId = ThreadId.make(lead!.thread_id);
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("hold"),
        threadId,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("held-message"),
        threadId,
        messageId: MessageId.make("held-message"),
        text: "Held",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("held-second"),
        threadId,
        messageId: MessageId.make("held-second"),
        text: "Held",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("hold-queue"),
        threadId,
      });
      assert.strictEqual(
        (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!.status,
        "queued",
      );
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
      yield* queue.enqueue(event("busy"));
      yield* queue.enqueue({ ...event("other"), agentId: AvalonAgentId.make("lead-z") });
      yield* TestClock.adjust("20 seconds");
      const next = (yield* queue.readyLeads(orgId))[0];
      assert.strictEqual(next?.agentId, "lead-z");
      yield* Fiber.join(
        yield* (yield* WakeupRunner.WakeupRunner)
          .runOnce(orgId, next!.agentId)
          .pipe(Effect.forkChild),
      );
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'other'`, [
        { state: "done" },
      ]);
      assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events WHERE event_id = 'busy'`, [
        { state: "queued" },
      ]);
    }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("reads running spend from the wake-up's projected T3 attempts", () =>
    Effect.gen(function* () {
      yield* seed;
      const chatId = "owner-chat";
      const message = yield* ownerSays("spend", chatId);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(message);
      yield* Fiber.join(yield* run());
      // T3 has persisted the last usage, but Avalon has not yet settled its wake-up.
      yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL WHERE org_id = ${orgId}`;
      yield* sql`INSERT INTO avalon_budget_limits (org_id, limits_json)
        VALUES (${orgId}, '{"leadUnits":100,"workerUnits":null}')`;
      yield* Layer.build(
        RunningSpend.layer.pipe(
          Layer.provide(Layer.succeed(Scheduler, { register: (_name, job) => Effect.orDie(job) })),
        ),
      );
      const notices = yield* sql`SELECT 1 FROM avalon_messages
        WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.runningSpend}%:quarter`}`;
      assert.lengthOf(notices, 1);
    }).pipe(Effect.provide(harnessWith({}, chatLayers)), provideDeterministicTestRuntime),
  );

  it.effect("steers a second message in the lane into the running turn, in the same wake-up", () =>
    Effect.gen(function* () {
      const wholeThreadReads: Array<ThreadId> = [];
      const holdRunning = yield* Deferred.make<void>();
      const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* ownerSays("ask"));
        const running = yield* threads.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        const fiber = yield* run();
        yield* Fiber.join(running);
        yield* queue.enqueue(yield* ownerSays("again"));
        const steered = yield* Queue.take(providerSteers);
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(wholeThreadReads, [], "the wake-up read no thread's whole history");
        const [wakeup, ...others] = yield* sql<{
          wakeupId: string;
          runId: string;
          threadId: string;
          status: string;
        }>`
          SELECT wakeup_id AS "wakeupId", run_id AS "runId", thread_id AS "threadId", status
          FROM avalon_wakeups ORDER BY wakeup_id`;
        assert.lengthOf(others, 0);
        assert.strictEqual(wakeup!.status, "completed");
        assert.deepStrictEqual(steered, {
          runId: wakeup!.runId,
          messageId: AvalonIdentity.steerMessageId(AvalonWakeupId.make(wakeup!.wakeupId), 1),
        });
        // One turn answered both: the steer started no run of its own.
        const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
        assert.deepStrictEqual(
          runs.map((entry) => entry.id),
          [wakeup!.runId],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
          ["again", "ask"].map((id) => ({
            event_id: id,
            state: "done",
            wakeup_id: wakeup!.wakeupId,
          })),
        );
        // Answered, so no later wake-up is owed it.
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
      }).pipe(
        Effect.scoped,
        Effect.provide(harness({ holdRunning, providerSteers, wholeThreadReads })),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["replies", "stops"] as const)(
    "a working run owns its lane for 45 minutes, then %s",
    (ending) =>
      Effect.gen(function* () {
        const work = yield* Queue.unbounded<void>();
        const holdRunning = yield* Deferred.make<void>();
        const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        const prompts: AvalonLeadPromptInput[] = [];
        const replyText = "The requested work is complete.";
        yield* Effect.gen(function* () {
          yield* privateRequest("long-run");
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const fiber = yield* run();
          const [wake] = yield* sql<{ id: AvalonWakeupId; threadId: ThreadId; startedAt: number }>`
            SELECT wakeup_id AS id, thread_id AS "threadId", started_at AS "startedAt" FROM avalon_wakeups`;
          assert.isDefined(wake);
          yield* toolCall(work, wake!.threadId);
          const later = ["z-first-late", "a-second-late"];
          const received: Array<{ runId: string; messageId: string }> = [];
          for (let minute = 5; minute <= 45; minute += 5) {
            yield* TestClock.setTime(wake!.startedAt + minute * 60_000);
            assert.deepStrictEqual(
              yield* sql`SELECT status FROM avalon_wakeups`,
              [{ status: "running" }],
              `wake-up status at minute ${minute}`,
            );
            yield* toolCall(work, wake!.threadId);
            if (ending === "replies" && (minute === 25 || minute === 30)) {
              const next = yield* ownerSays(later[minute === 25 ? 0 : 1]!, "direct");
              yield* sql`UPDATE avalon_chats SET last_seq = (
                SELECT MAX(seq) FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = 'direct')
                WHERE org_id = ${orgId} AND chat_id = 'direct'`;
              yield* queue.enqueue({ ...next, receivedAt: yield* DateTime.now });
              received.push(yield* Queue.take(providerSteers));
            }
          }
          assert.isUndefined(fiber.pollUnsafe());
          const now = yield* Clock.currentTimeMillis;
          if (ending === "stops") {
            const stop = yield* AvalonStop.AvalonStop;
            yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
            assert.deepStrictEqual(
              yield* stop.interrupt(
                [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
                {
                  orgId,
                  wakeupId: wake!.id,
                },
              ),
              { interrupted: true },
            );
            yield* Fiber.join(fiber);
            assert.strictEqual(yield* Clock.currentTimeMillis, now);
            assert.deepStrictEqual(yield* sql`SELECT status, ended_at FROM avalon_wakeups`, [
              { status: "interrupted", ended_at: now },
            ]);
            assert.strictEqual(
              (yield* threads.getThreadProjection(wake!.threadId)).runs[0]?.status,
              "interrupted",
            );
            return;
          }
          const projection = yield* threads.getThreadProjection(wake!.threadId);
          assert.deepStrictEqual(
            received,
            later.map((_, index) => ({
              runId: projection.runs[0]!.id,
              messageId: AvalonIdentity.steerMessageId(wake!.id, index + 1),
            })),
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, wakeup_id FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "claimed", wakeup_id: wake!.id })),
          );
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status, ended_at FROM avalon_wakeups`, [
            { status: "completed", ended_at: now },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId}
              AND chat_id = 'direct' AND author_kind = 'agent' AND status = 'posted' ORDER BY seq`,
            [{ body: replyText }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, replied_at IS NOT NULL AS answered FROM avalon_events WHERE event_id = 'long-run'`,
            [{ state: "done", answered: 1 }],
          );
          assert.deepStrictEqual(
            prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
            [["long-run"]],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "done" })),
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                work,
                prompts,
                providerSteers,
                replyText,
                ...(ending === "stops"
                  ? { untilInterrupted: true }
                  : { holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined) }),
              },
              ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers three people in their own direct chats with one agent at the same time", () =>
    Effect.gen(function* () {
      const holdOwner = yield* Deferred.make<void>();
      const holdOthers = yield* Deferred.make<void>();
      const ownerRunning = yield* Deferred.make<void>();
      const teammateRunning = yield* Deferred.make<void>();
      const coOwnerRunning = yield* Deferred.make<void>();
      const prompts: AvalonLeadPromptInput[] = [];
      const chatOf = new Map<ThreadId, string>();
      // Provider sessions open only in a folder that exists.
      const fs = yield* FileSystem.FileSystem;
      const folders = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const leadFolder = `${folders}/memory-read-lead`;
      const teammateFolder = `${folders}/memory-read-lead-cteammate`;
      yield* fs.makeDirectory(leadFolder);
      yield* fs.makeDirectory(teammateFolder);
      const coOwnerFolder = `${folders}/memory-read-lead-ccoowner`;
      yield* fs.makeDirectory(coOwnerFolder);
      const emptied: boolean[] = [];
      const cwds = yield* Queue.unbounded<string | null>();
      const folderChats: string[] = [];
      const answer = (chat: string | undefined) =>
        chat === "teammate-direct"
          ? "Invented answer for the teammate."
          : chat === "co-owner-direct"
            ? "Invented answer for the co-owner."
            : "Invented answer for the owner.";
      yield* Effect.gen(function* () {
        yield* privateRequest("owner-ask");
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at}, 'member'),
            ('co-owner', ${orgId}, 'co-owner', 'Co-owner', ${at}, 'co_owner')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('teammate-direct', ${orgId}, 'direct', 'teammate:lead', 1, ${at}),
            ('co-owner-direct', ${orgId}, 'direct', 'co-owner:lead', 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
          VALUES ('teammate-in-direct', ${orgId}, 'teammate-direct', 'person', 'teammate', NULL, 'member', ${at}),
            ('agent-in-teammate-direct', ${orgId}, 'teammate-direct', 'agent', NULL, ${agentId}, 'member', ${at}),
            ('co-owner-in-direct', ${orgId}, 'co-owner-direct', 'person', 'co-owner', NULL, 'member', ${at}),
            ('agent-in-co-owner-direct', ${orgId}, 'co-owner-direct', 'agent', NULL, ${agentId}, 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('teammate-ask', ${orgId}, 'teammate-direct', 1, 'human', 'teammate', 'teammate-in-direct',
            'member', 'text', 'Invented teammate question', '[]', 'posted', ${at}),
          ('co-owner-ask', ${orgId}, 'co-owner-direct', 1, 'human', 'co-owner', 'co-owner-in-direct',
            'member', 'text', 'Invented co-owner question', '[]', 'posted', ${at})`;
        yield* (yield* WakeupRunner.WakeupRunner).start;
        yield* TestClock.adjust("20 seconds");
        yield* Deferred.await(ownerRunning);
        // The teammate and the co-owner write while the owner's turn runs.
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        for (const who of ["teammate", "co-owner"]) {
          yield* (yield* Floor.AvalonFloor).open(
            Option.getOrThrow(
              yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(`${who}-ask`) }),
            ),
            Option.getOrThrow(
              yield* repo.getChat({ orgId, chatId: AvalonChatId.make(`${who}-direct`) }),
            ),
          );
          yield* queue.enqueue({
            ...laneMessage(`${who}-ask`, `${who}-direct`, who, `${who}-in-direct`),
            receivedAt: yield* DateTime.now,
          });
        }
        yield* TestClock.adjust("3 seconds");
        const wakeups = () =>
          sql<{
            eventId: string;
            status: string;
            threadId: string;
            chatId: string;
            audience: string;
          }>`
            SELECT e.event_id AS "eventId", w.status, w.thread_id AS "threadId",
              w.reply_chat_id AS "chatId", w.audience
            FROM avalon_wakeups w JOIN avalon_events e ON e.why_wakeup_id = w.wakeup_id
            ORDER BY e.event_id`;
        // Within three seconds each one's turn runs beside the owner's, on its own thread, the
        // teammate's read only by them (a shared turn has no file tools).
        // Their provider starts read their folders from disk (the real project service and
        // runtime policy), which no clock step waits for: await both turns, then only timers remain.
        yield* Deferred.await(teammateRunning);
        yield* Deferred.await(coOwnerRunning);
        const both = yield* wakeups();
        assert.deepStrictEqual(
          both.map(({ eventId, status, chatId, audience }) => ({
            eventId,
            status,
            chatId,
            audience,
          })),
          [
            {
              eventId: "co-owner-ask",
              status: "running",
              chatId: "co-owner-direct",
              audience: "owner_only",
            },
            { eventId: "owner-ask", status: "running", chatId: "direct", audience: "owner_only" },
            {
              eventId: "teammate-ask",
              status: "running",
              chatId: "teammate-direct",
              audience: "shared",
            },
          ],
        );
        assert.strictEqual(new Set(both.map(({ threadId }) => threadId)).size, 3);
        yield* Deferred.succeed(holdOthers, undefined);
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const passUntil = (statuses: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            for (let second = 0; second < 120; second++) {
              const now = (yield* wakeups()).map(({ status }) => status);
              if (now.join() === statuses.join()) break;
              yield* TestClock.adjust("1 second");
              yield* worker.drain();
            }
            assert.deepStrictEqual(
              (yield* wakeups()).map(({ status }) => status),
              statuses,
            );
          });
        yield* passUntil(["completed", "running", "completed"]);
        const replies = () =>
          sql<{
            chatId: string;
            body: string;
          }>`SELECT chat_id AS "chatId", body FROM avalon_messages
            WHERE org_id = ${orgId} AND author_kind = 'agent' AND status = 'posted' ORDER BY seq, chat_id`;
        assert.sameDeepMembers(
          [...(yield* replies())],
          [
            { chatId: "teammate-direct", body: answer("teammate-direct") },
            { chatId: "co-owner-direct", body: answer("co-owner-direct") },
          ],
        );
        yield* Deferred.succeed(holdOwner, undefined);
        yield* passUntil(["completed", "completed", "completed"]);
        assert.sameDeepMembers(
          [...(yield* replies())],
          [
            { chatId: "teammate-direct", body: answer("teammate-direct") },
            { chatId: "co-owner-direct", body: answer("co-owner-direct") },
            { chatId: "direct", body: answer("direct") },
          ],
        );
        // Each turn was built from its own person's message only.
        assert.sameDeepMembers(
          prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
          [["owner-ask"], ["teammate-ask"], ["co-owner-ask"]],
        );
        const chat = yield* ChatService.AvalonChatService;
        const teammate = {
          _tag: "person" as const,
          orgId,
          personId: AvalonPersonId.make("teammate"),
        };
        const peek = yield* Effect.result(
          chat.history(teammate, { chatId: AvalonChatId.make("direct"), beforeSeq: 10, limit: 10 }),
        );
        assert.isTrue(Result.isFailure(peek));
        const own = yield* chat.history(teammate, {
          chatId: AvalonChatId.make("teammate-direct"),
          beforeSeq: 10,
          limit: 10,
        });
        assert.notInclude(JSON.stringify(own), "Invented question");
        assert.notInclude(JSON.stringify(own), answer("direct"));
        // The owner's turn runs in the lead's own folder, emptied once, for it; each other turn
        // in its chat's folder, which its thread keeps and its provider session opens in.
        const threads = yield* sql<{ chatId: string; folder: string | null }>`
          SELECT w.reply_chat_id AS "chatId", json_extract(t.payload_json, '$.worktreePath') AS "folder"
          FROM avalon_wakeups w JOIN orchestration_v2_projection_threads t ON t.thread_id = w.thread_id
          ORDER BY w.reply_chat_id`;
        assert.deepStrictEqual(threads, [
          { chatId: "co-owner-direct", folder: coOwnerFolder },
          { chatId: "direct", folder: null },
          { chatId: "teammate-direct", folder: teammateFolder },
        ]);
        assert.deepStrictEqual(emptied, [true, false, false]);
        assert.sameMembers(
          [...new Set(yield* Queue.clear(cwds))],
          [leadFolder, teammateFolder, coOwnerFolder],
        );
        assert.sameMembers(folderChats, ["teammate-direct", "co-owner-direct"]);
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prompts,
              realProjects: cwds,
              prepare: (_orgId, _wakeupId, _view, turn) =>
                Effect.sync(() => {
                  emptied.push(turn?.files === true);
                  return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: leadFolder };
                }),
              chatCheckout: (_orgId, _lead, chat) =>
                Effect.sync(() => {
                  folderChats.push(chat);
                  return chat === "teammate-direct" ? teammateFolder : coOwnerFolder;
                }),
              // A teammate's turn is shared and runs on a shared thread; the owner's started first.
              beforeTurn: (input) =>
                Effect.sync(() => {
                  if (chatOf.has(input.threadId)) return;
                  chatOf.set(
                    input.threadId,
                    input.threadId.startsWith(SHARED_THREAD_PREFIX)
                      ? "teammate-direct"
                      : chatOf.size === 0
                        ? "direct"
                        : "co-owner-direct",
                  );
                }),
              holdRunning: (_ordinal, threadId) =>
                chatOf.get(threadId) === "direct" ? holdOwner : holdOthers,
              onTurn: ({ threadId }) =>
                Deferred.succeed(
                  chatOf.get(threadId) === "direct"
                    ? ownerRunning
                    : chatOf.get(threadId) === "teammate-direct"
                      ? teammateRunning
                      : coOwnerRunning,
                  undefined,
                ).pipe(Effect.asVoid),
              replyText: (_ordinal, threadId) => answer(chatOf.get(threadId)),
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), provideDeterministicTestRuntime),
  );

  it.effect("a turn works in a folder holding only what everyone in its chat may read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folders = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const leadFolder = `${folders}/memory-read-lead`;
      yield* fs.makeDirectory(leadFolder);
      const cwds = yield* Queue.unbounded<string | null>();
      const checkoutCalls: Array<{
        readonly chat: string;
        readonly reset: boolean;
        readonly audienceKey: string | undefined;
      }> = [];
      const filesIn = (folder: string) =>
        fs
          .readDirectory(folder, { recursive: true })
          .pipe(
            Effect.map((all) =>
              all.filter((file) => file !== ".git" && !file.startsWith(".git/")).toSorted(),
            ),
          );
      yield* Effect.gen(function* () {
        yield* privateRequest("owner-ask");
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-11-08T00:00:00.000Z";
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at}, 'member')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('teammate-direct', ${orgId}, 'direct', 'teammate:lead', 0, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('team-room', ${orgId}, 'team_group', 'Invented room', 0, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at, task_record_id)
          VALUES ('task-room', ${orgId}, 'team_group', 'Invented task', 0, ${at}, 'invented-task')`;
        for (const chat of ["teammate-direct", "team-room", "task-room"]) {
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
            VALUES (${`teammate-in-${chat}`}, ${orgId}, ${chat}, 'person', 'teammate', NULL, 'member', ${at}),
              (${`agent-in-${chat}`}, ${orgId}, ${chat}, 'agent', NULL, ${agentId}, 'member', ${at})`;
          if (chat !== "teammate-direct")
            yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
              VALUES (${`owner-in-${chat}`}, ${orgId}, ${chat}, 'person', 'owner', NULL, 'owner', ${at})`;
        }
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const settle = (done: number) =>
          Effect.gen(function* () {
            yield* TestClock.adjust("20 seconds");
            yield* (yield* WakeupRunner.WakeupRunner).runOnce(orgId, agentId);
            yield* worker.drain();
            const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_wakeups
              WHERE org_id = ${orgId} AND status = 'completed'`;
            assert.strictEqual(row?.n ?? 0, done);
            return [...new Set(yield* Queue.clear(cwds))];
          });
        const ownFolder = yield* settle(1);
        assert.deepStrictEqual(ownFolder, [leadFolder]);
        assert.deepStrictEqual(yield* filesIn(leadFolder), ["claims", "claims/private.md"]);
        const turnFolders = new Set([leadFolder]);
        for (const [index, chat] of ["teammate-direct", "team-room", "task-room"].entries()) {
          const id = `teammate-ask-${chat}`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at)
            VALUES (${id}, ${orgId}, ${chat}, 1, 'human', 'teammate', ${`teammate-in-${chat}`},
              'member', 'text', 'Invented teammate question', '[]', 'posted', ${at})`;
          yield* sql`UPDATE avalon_chats SET last_seq = 1 WHERE org_id = ${orgId} AND chat_id = ${chat}`;
          yield* (yield* Floor.AvalonFloor).open(
            Option.getOrThrow(
              yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(id) }),
            ),
            Option.getOrThrow(yield* repo.getChat({ orgId, chatId: AvalonChatId.make(chat) })),
          );
          yield* queue.enqueue({
            ...laneMessage(id, chat, "teammate", `teammate-in-${chat}`),
            receivedAt: yield* DateTime.now,
          });
          const [folder, ...more] = yield* settle(index + 2);
          assert.deepStrictEqual(more, [], chat);
          assert.isDefined(folder, chat);
          // Its own folder, made for it, with none of the owner's memory in it.
          assert.isFalse(turnFolders.has(folder!), chat);
          turnFolders.add(folder!);
          assert.deepStrictEqual(yield* filesIn(folder!), [], chat);
        }
        // Bills read on a card: outside text, so never the lead's folder, even on the owner's own
        // card; on a card a teammate reads, the turn is theirs as well as the owner's.
        for (const [index, card] of ["direct", "teammate-direct"].entries()) {
          const hash = String(index + 1).repeat(64);
          const eventId = `bills-${card}`;
          yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
              name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
              widget_id, added_by_person_id, added_at, state, event_id, reads)
            VALUES (${orgId}, ${hash}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-00000000000${index + 1}`},
              ${card}, ${`bills:${card}`}, 'IMG_0001.png', 'image', 'image/png', 68, ${card}, 0,
              ${agentId}, ${card}, ${`bills:${card}`}, 'owner', 0, 'reading', ${eventId}, 1)`;
          yield* queue.enqueue(
            decodeEvent({
              _tag: "bills.read",
              orgId,
              agentId,
              eventId,
              receivedAt: DateTime.formatIso(yield* DateTime.now),
              dedupeKey: null,
              provenance: { _tag: "system" },
              chatId: card,
              batchId: card,
              bills: [hash],
            }),
          );
          const [folder, ...more] = yield* settle(index + 5);
          assert.deepStrictEqual(more, [], card);
          assert.isDefined(folder, card);
          // The card's chat's own folder, made fresh, as that chat's other turns get.
          assert.notStrictEqual(folder, leadFolder, card);
          assert.deepStrictEqual(yield* filesIn(folder!), [], card);
        }
        // The owner's own message or reaction in a room a teammate reads is shared: the turn
        // answers there, so it gets that room's folder, never the lead's.
        const ownerId = "owner-ask-team-room";
        const [room] = yield* sql<{ seq: number }>`SELECT last_seq + 1 AS seq FROM avalon_chats
          WHERE org_id = ${orgId} AND chat_id = 'team-room'`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${ownerId}, ${orgId}, 'team-room', ${room!.seq}, 'human', 'owner', 'owner-in-team-room',
            'owner', 'text', 'Invented owner question', '[]', 'posted', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = ${room!.seq} WHERE org_id = ${orgId} AND chat_id = 'team-room'`;
        yield* (yield* Floor.AvalonFloor).open(
          Option.getOrThrow(
            yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(ownerId) }),
          ),
          Option.getOrThrow(yield* repo.getChat({ orgId, chatId: AvalonChatId.make("team-room") })),
        );
        yield* queue.enqueue({
          ...laneMessage(ownerId, "team-room", "owner", "owner-in-team-room"),
          receivedAt: yield* DateTime.now,
        });
        const [ownerFolder, ...moreOwner] = yield* settle(7);
        assert.deepStrictEqual(moreOwner, []);
        assert.notStrictEqual(ownerFolder, leadFolder);
        assert.deepStrictEqual(yield* filesIn(ownerFolder!), []);
        yield* queue.enqueue(
          decodeEvent({
            _tag: "chat.reaction",
            orgId,
            agentId,
            eventId: "owner-reaction",
            receivedAt: DateTime.formatIso(yield* DateTime.now),
            dedupeKey: "owner-reaction",
            provenance: { _tag: "human", personId: "owner", memberId: "owner-in-task-room" },
            chatId: "task-room",
            messageId: "teammate-ask-task-room",
            emoji: "👍",
          }),
        );
        const [reactionFolder, ...moreReaction] = yield* settle(8);
        assert.deepStrictEqual(moreReaction, []);
        assert.notStrictEqual(reactionFolder, leadFolder);
        assert.deepStrictEqual(yield* filesIn(reactionFolder!), []);
        const ownerTurns = yield* sql<{
          events: string;
          audience: string;
        }>`SELECT event_ids AS events,
            audience FROM avalon_wakeups WHERE org_id = ${orgId}
            AND (event_ids LIKE '%owner-ask-team-room%' OR event_ids LIKE '%owner-reaction%')
          ORDER BY started_at`;
        assert.deepStrictEqual(
          ownerTurns.map(({ audience }) => audience),
          ["shared", "shared"],
        );
        const audiences = yield* sql<{
          events: string;
          audience: string;
        }>`SELECT event_ids AS events,
            audience FROM avalon_wakeups WHERE org_id = ${orgId} AND event_ids LIKE '%bills-%'
          ORDER BY event_ids`;
        assert.deepStrictEqual(
          audiences.map(({ audience }) => audience),
          ["owner_only", "shared"],
        );
        const [shared] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
          FROM avalon_wakeups WHERE org_id = ${orgId} AND audience = 'shared'`;
        assert.strictEqual(shared?.n, 6);
        // Shared chat turns pass the sorted active readers and their level; bills turns get a
        // fresh folder of their own with no key.
        const bothReaders = "owner:owner,teammate:teammate";
        assert.deepStrictEqual(checkoutCalls, [
          { chat: "teammate-direct", reset: false, audienceKey: "teammate:teammate" },
          { chat: "team-room", reset: false, audienceKey: bothReaders },
          { chat: "task-room", reset: false, audienceKey: bothReaders },
          { chat: "direct#outside", reset: true, audienceKey: undefined },
          { chat: "teammate-direct#outside", reset: true, audienceKey: undefined },
          { chat: "team-room", reset: false, audienceKey: bothReaders },
          { chat: "task-room", reset: false, audienceKey: bothReaders },
        ]);
        // A teammate made co-owner, then removed from the company: each changes the readers.
        const reactAgain = (eventId: string, done: number, personId = "owner") =>
          Effect.gen(function* () {
            yield* queue.enqueue(
              decodeEvent({
                _tag: "chat.reaction",
                orgId,
                agentId,
                eventId,
                receivedAt: DateTime.formatIso(yield* DateTime.now),
                dedupeKey: eventId,
                provenance: { _tag: "human", personId, memberId: `${personId}-in-task-room` },
                chatId: "task-room",
                messageId: "teammate-ask-task-room",
                emoji: "👍",
              }),
            );
            yield* settle(done);
            return checkoutCalls.at(-1)?.audienceKey;
          });
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        assert.strictEqual(yield* reactAgain("promoted", 9), "owner:owner,teammate:owner");
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        assert.strictEqual(yield* reactAgain("demoted", 10), bothReaders);
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE org_id = ${orgId} AND person_id = 'teammate'`;
        // Removed, they stay behind its turns at their own narrower sight: never the owner's folder.
        assert.strictEqual(yield* reactAgain("removed", 11), "owner:owner,teammate:removed");
        // Someone not in the chat whose act the turn carries out is behind it too (`peopleBehind`).
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('outsider', ${orgId}, 'outsider', 'Outsider', ${at}, 'member')`;
        assert.strictEqual(
          yield* reactAgain("outsider-reacts", 12, "outsider"),
          "outsider:teammate,owner:owner,teammate:removed",
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              realProjects: cwds,
              // The owner's memory, as the lead's own checkout holds it.
              prepare: () =>
                fs
                  .makeDirectory(`${leadFolder}/claims`, { recursive: true })
                  .pipe(
                    Effect.andThen(
                      fs.writeFileString(`${leadFolder}/claims/private.md`, "Invented owner note"),
                    ),
                    Effect.as({ head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: leadFolder }),
                    Effect.orDie,
                  ),
              chatCheckout: (_orgId, _lead, chat, options) =>
                Effect.gen(function* () {
                  checkoutCalls.push({
                    chat: "outside" in options ? `${chat}#outside` : chat,
                    reset: "reset" in options,
                    audienceKey: "audienceKey" in options ? options.audienceKey : undefined,
                  });
                  const folder = `${folders}/memory-read-lead-c${chat}`;
                  yield* fs.remove(folder, { recursive: true, force: true });
                  yield* fs.makeDirectory(folder);
                  return folder;
                }).pipe(Effect.orDie),
            },
            ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), provideDeterministicTestRuntime),
  );

  it.effect.each(["fails", "never returns"] as const)(
    "returns an undelivered steer to the queue when its send %s",
    (sendOutcome) =>
      Effect.gen(function* () {
        const sending = yield* Deferred.make<void>();
        const holdRunning = yield* Deferred.make<void>();
        const prompts: AvalonLeadPromptInput[] = [];
        const failSend = yield* Deferred.make<void>();
        const heldSender = Layer.effect(
          ThreadManagement.ThreadManagementService,
          Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
            ...threads,
            sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) =>
              input.mode === "steer"
                ? Deferred.succeed(sending, undefined).pipe(
                    Effect.andThen(Deferred.await(failSend)),
                    Effect.andThen(
                      Effect.fail(
                        new ThreadManagement.ThreadManagementThreadArchivedError({
                          threadId: input.threadId,
                        }),
                      ),
                    ),
                  )
                : threads.sendToThread(input),
          })),
        );
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const later = ["z-first-refused", "a-second-refused"];
          yield* queue.enqueue({
            ...(yield* ownerSays(later[0]!)),
            receivedAt: yield* DateTime.now,
          });
          yield* Deferred.await(sending);
          yield* TestClock.adjust("1 second");
          yield* queue.enqueue({
            ...(yield* ownerSays(later[1]!)),
            receivedAt: yield* DateTime.now,
          });
          const steer = sql`SELECT state, attempts, wakeup_id FROM avalon_events WHERE event_id IN ${sql.in(later)}`;
          if (sendOutcome === "fails") yield* Deferred.succeed(failSend, undefined);
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
          assert.deepStrictEqual(
            yield* steer,
            later.map(() => ({ state: "queued", attempts: 0, wakeup_id: null })),
          );
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(
            prompts.map((prompt) => prompt.events.map((event) => event.eventId)),
            [["ask"], later],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id IN ${sql.in(later)}`,
            later.map(() => ({ state: "done" })),
          );
        }).pipe(
          Effect.provide(
            harnessWith(
              { prompts, holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined) },
              heldSender,
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "keeps steering the same chat after ten steers without inserting other chats or triggers",
    () =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const providerSteers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        yield* Effect.gen(function* () {
          yield* seed;
          yield* seedDirectChats;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const [wake] = yield* sql<{
            wakeupId: AvalonWakeupId;
            runId: string;
            threadId: ThreadId;
          }>`
          SELECT wakeup_id AS "wakeupId", run_id AS "runId", thread_id AS "threadId" FROM avalon_wakeups`;
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === "provider-turn.updated" && event.payload.status === "running",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          const waiting = [
            yield* ownerSays("other-chat", "other-direct"),
            forkEvent("repo"),
            ...(["reminder", "scheduled_task"] as const).map((type) =>
              decodeEvent({
                ...event(type),
                _tag: "deferral.due",
                receivedAt: "2026-11-08T00:00:00.000Z",
                subject:
                  type === "reminder"
                    ? { type, itemId: type }
                    : { type, itemId: type, runId: "fire" },
                lateByMs: 0,
              }),
            ),
          ];
          for (const pending of waiting) yield* queue.enqueue(pending);
          for (let n = 1; n <= 12; n++) {
            yield* queue.enqueue(yield* ownerSays(`steer-${n}`));
            assert.deepStrictEqual(yield* Queue.take(providerSteers), {
              runId: wake!.runId,
              messageId: AvalonIdentity.steerMessageId(wake!.wakeupId, n),
            });
          }
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts, wakeup_id FROM avalon_events
          WHERE event_id IN ${sql.in(waiting.map((pending) => pending.eventId))}`,
            waiting.map(() => ({ state: "queued", attempts: 0, wakeup_id: null })),
          );
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
        }).pipe(Effect.provide(harness({ holdRunning, providerSteers })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["chain", "fresh", "steer", "other agent"] as const)(
    "finished task history, under the old rule: %s",
    (scenario) =>
      Effect.gen(function* () {
        let onTurn: Effect.Effect<void> = Effect.void;
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sink = yield* EventSink.EventSinkV2;
          const taskWake = yield* TaskWake.make;
          yield* wake("first", "owner-chat");
          const [first] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
            SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          const { wakeupId, threadId } = first!;
          const thread = yield* threads.getThreadProjection(threadId);
          const firstRun = thread.runs[0]!;
          const projectId = thread.thread.projectId;
          const mark = markOutside({ orgId, wakeupId }, "web:example.invalid");
          const changeBinding = Effect.fn("test.changeBinding")(function* (
            run: OrchestrationV2Run,
            providerThreadId: OrchestrationV2Run["providerThreadId"],
          ) {
            yield* sink.write({
              events: [
                {
                  id: EventId.make(`binding:${run.id}`),
                  type: "run.updated",
                  threadId,
                  runId: run.id,
                  occurredAt: yield* DateTime.now,
                  payload: { ...run, providerThreadId },
                },
              ],
            });
          });
          const take = Effect.fn("test.take")(function* (
            parent: OrchestrationV2Run,
            key: string,
            expected: boolean,
          ) {
            const started = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();
            onTurn = Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
            );
            const task = yield* taskNotice(threadId, parent, key);
            const { run: noticeRun, message } = yield* task.dispatch;
            yield* Deferred.await(started);
            yield* taskWake.enqueue(message);
            const fiber = yield* run();
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(fiber);
            onTurn = Effect.void;
            const [claim] = yield* sql<{ wakeupId: string }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE run_id = ${noticeRun.id}`;
            assert.isDefined(claim, "the finished-task run was claimed");
            assert.strictEqual(yield* outsideRead({ orgId, wakeupId: claim!.wakeupId }), expected);
            return (yield* threads.getThreadProjection(threadId)).runs.find(
              (run) => run.id === noticeRun.id,
            )!;
          });
          if (scenario === "chain") {
            yield* mark;
            const second = yield* take(firstRun, "one", true);
            // Historical provider bindings can be absent; the resumed history still owns both runs.
            yield* changeBinding(firstRun, null);
            yield* changeBinding(second, null);
            yield* take({ ...second, providerThreadId: null }, "two", true);
          } else if (scenario === "fresh" || scenario === "steer") {
            if (scenario === "fresh") yield* mark;
            yield* wake("fresh", "owner-chat");
            const fresh = (yield* threads.getThreadProjection(threadId)).runs.at(-1)!;
            assert.isTrue(fresh.freshContext);
            if (scenario === "fresh") {
              yield* changeBinding(firstRun, fresh.providerThreadId);
              yield* take(fresh, "after-fresh", false);
            } else {
              // A late steer is attributed to its old wake-up even after another root started.
              onTurn = mark.pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
              const steer = yield* threads.sendToThread({
                commandId: CommandId.make("late-steer"),
                projectId,
                threadId,
                mode: "queue",
                messageId: MessageId.make(AvalonIdentity.steerMessageId(wakeupId, 1)),
                text: "Late steer",
                attachments: [],
                createdBy: "system",
                creationSource: "server",
              });
              yield* threads.waitForThread({
                projectId,
                threadId,
                runId: steer.run.id,
                timeoutMs: 60_000,
              });
              assert.isTrue(yield* outsideRead({ orgId, wakeupId }));
              yield* take(steer.run, "after-steer", true);
            }
          } else {
            const otherAgent = AvalonAgentId.make("other-lead");
            const otherWake = AvalonWakeupId.make("other-wake");
            const other = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
              commandId: CommandId.make("other-launch"),
              projectId,
              title: "Other lead",
              modelSelection: thread.thread.modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              workspaceStrategy: { type: "root" },
              initialMessage: {
                messageId: MessageId.make(AvalonIdentity.wakeupMessageId(otherWake)),
                text: "Other wake",
                attachments: [],
              },
              createdBy: "system",
              creationSource: "server",
            });
            yield* sql`INSERT INTO avalon_agents
              (agent_id, org_id, display_name, role, owner_person_id, created_at)
              SELECT ${otherAgent}, org_id, 'Other Lead', role, owner_person_id, created_at
              FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
            yield* sql`INSERT INTO avalon_leads
              (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
              SELECT ${otherAgent}, org_id, 'Other Lead', level_since, models_json,
                worker_projects_json, owner_chat_id
              FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
            yield* sql`INSERT INTO avalon_wakeups
              (wakeup_id, org_id, agent_id, thread_id, run_id, model, started_at, status, event_ids)
              VALUES (${otherWake}, ${orgId}, ${otherAgent}, ${other.threadId},
                ${other.projection.runs[0]!.id}, 'test', 0, 'completed', '[]')`;
            yield* markOutside({ orgId, wakeupId: otherWake }, "web:example.invalid");
            yield* take(firstRun, "foreign", false);
          }
        }).pipe(
          Effect.scoped,
          Effect.provide(
            harness({ onTurn: () => Effect.suspend(() => onTurn), settings: OLD_RULE }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "two tasks finish together, the marked one steered into the clean one's run before the claim: the claimer is outside-read from the claim",
    () =>
      Effect.gen(function* () {
        let onTurn: Effect.Effect<void> = Effect.void;
        let atClaim: Effect.Effect<void> = Effect.void;
        let prepares = 0;
        yield* Effect.gen(function* () {
          yield* seed;
          const sql = yield* SqlClient.SqlClient;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const taskWake = yield* TaskWake.make;
          yield* wake("first", "owner-chat");
          const [first] = yield* sql<{ threadId: ThreadId }>`
            SELECT thread_id AS "threadId" FROM avalon_wakeups`;
          const threadId = first!.threadId;
          const parent = (yield* threads.getThreadProjection(threadId)).runs[0]!;
          yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
            VALUES (${orgId}, 'task:child-task-marked', 0, 'web:news.example.com')`;
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          onTurn = Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
          );
          // The clean task's notice starts its run at once; the marked one is steered into it.
          const clean = yield* taskNotice(threadId, parent, "clean");
          const { run: noticeRun, message: cleanNotice } = yield* clean.dispatch;
          yield* Deferred.await(started);
          const marked = yield* taskNotice(threadId, parent, "marked");
          // As T3 records a notice it steered into a running turn: the message, in that run.
          const now = yield* DateTime.now;
          const markedNotice = {
            id: marked.notice,
            threadId,
            runId: noticeRun.id,
            nodeId: null,
            role: "user" as const,
            text: "A delegated task finished.",
            attachments: [],
            streaming: false,
            createdAt: now,
            updatedAt: now,
            createdBy: "agent" as const,
            creationSource: "server" as const,
            delegatedCompletion: { parentRunId: parent.id, generation: 1, taskIds: marked.taskIds },
          };
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              {
                id: EventId.make("steered-notice:marked"),
                type: "message.updated",
                threadId,
                runId: noticeRun.id,
                occurredAt: now,
                payload: markedNotice,
              },
            ],
          });
          // Avalon hears both before it claims the run: nobody owns it yet, so nothing is marked.
          yield* taskWake.enqueue(cleanNotice);
          yield* taskWake.enqueue(markedNotice);
          let claimRead: boolean | undefined;
          atClaim = Effect.gen(function* () {
            const [claim] = yield* sql<{ wakeupId: string }>`
              SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
              WHERE status = 'running' AND run_id = ${noticeRun.id}`;
            claimRead = yield* outsideRead({ orgId, wakeupId: claim!.wakeupId });
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
          const fiber = yield* run();
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(fiber);
          onTurn = Effect.void;
          // Read during preparation, after the claim and before any page decision.
          assert.isTrue(claimRead, "outside-read from the claim");
        }).pipe(
          Effect.scoped,
          Effect.provide(
            harness({
              onTurn: () => Effect.suspend(() => onTurn),
              prepare: () =>
                Effect.gen(function* () {
                  if (++prepares === 2) yield* atClaim;
                  return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
                }),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(QUESTION_ENDS)(
    "a delegated task's question reaches the chat it was asked from, once: %s",
    (how) =>
      Effect.gen(function* () {
        const ownerAnswers = how === "the owner answers it there";
        const childWorks = yield* Deferred.make<void>();
        const asks = yield* Deferred.make<void>();
        const question = "Keep the old invoices, or archive them?";
        const requestId = RuntimeRequestId.make("request:invoices");
        let onTurn: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;
        yield* Effect.gen(function* () {
          const threads = yield* ThreadManagement.ThreadManagementService;
          const projections = yield* ProjectionStore.ProjectionStoreV2;
          const bridge = yield* ReplyBridge.AvalonReplyBridge;
          const sql = yield* SqlClient.SqlClient;
          let child: ThreadId | undefined;
          let turns = 0;
          // As `t3_pending_request` answers it.
          const answer = Effect.suspend(() =>
            threads.dispatch({
              type: "runtime-request.respond",
              commandId: CommandId.make("answer-invoices"),
              threadId: child!,
              requestId,
              answers: { keep: "Archive" },
              createdBy: "agent",
              creationSource: "mcp",
            }),
          );
          onTurn = (threadId) =>
            Effect.gen(function* () {
              if (!threadId.startsWith(STORED_ID.prefix)) return;
              turns += 1;
              if (turns === 1) {
                const parent = (yield* threads.getThreadProjection(threadId)).runs[0]!;
                yield* threads.dispatch({
                  type: "delegated_task.request",
                  commandId: CommandId.make("delegate-invoices"),
                  parentThreadId: threadId,
                  parentRunId: parent.id,
                  parentNodeId: parent.rootNodeId!,
                  task: "Tidy the invoices",
                  completionWake: "always",
                  modelSelection: selection,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  createdBy: "agent",
                  creationSource: "mcp",
                });
                child = (yield* threads.getThreadProjection(threadId)).subagents[0]!.childThreadId!;
              }
              // The question's own turn wrote plain text, so Avalon asks for it with avalon_send.
              if (turns === 3) {
                const [turn] = yield* sql<{ wakeupId: AvalonWakeupId }>`
                  SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups WHERE status = 'running'`;
                yield* bridge.send({
                  orgId,
                  wakeupId: turn!.wakeupId,
                  text: question,
                  level: "now",
                });
              }
              if (turns === 4) {
                assert.isUndefined(
                  yield* outsideWorkRefusal(threadId, "t3_pending_request", { threadId: child }),
                );
                yield* answer;
              }
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
          const seen = (matches: (event: OrchestrationV2DomainEvent) => boolean) =>
            threads.streamDomainEvents.pipe(
              Stream.filter(matches),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped({ startImmediately: true }),
            );
          yield* privateRequest("ask");
          yield* Layer.build(TaskWake.layer);
          yield* (yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor).start();
          const childStarted = yield* seen(
            (event) =>
              event.type === "provider-turn.updated" &&
              event.threadId === child &&
              event.payload.status === "running",
          );
          yield* Fiber.join(yield* run());
          yield* Fiber.join(childStarted);
          const task = yield* threads.getThreadProjection(child!);
          const now = yield* DateTime.now;
          const reached = yield* seen(
            (event) =>
              event.type === "run.updated" &&
              event.threadId !== child &&
              event.payload.ordinal === 2 &&
              event.payload.status === (ownerAnswers ? "running" : "completed"),
          );
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              {
                id: EventId.make("event:invoices"),
                type: "runtime-request.updated",
                threadId: child!,
                runId: task.runs[0]!.id,
                occurredAt: now,
                payload: {
                  id: requestId,
                  nodeId: task.runs[0]!.rootNodeId!,
                  providerTurnId: null,
                  nativeRequestRef: null,
                  kind: "user_input",
                  status: "pending",
                  responseCapability: {
                    type: "live",
                    providerSessionId: task.providerSessions[0]!.id,
                  },
                  createdAt: now,
                  resolvedAt: null,
                },
              },
            ],
          });
          yield* Fiber.join(reached);
          if (how === "someone answered it first") yield* answer;
          if (how === "its task ended first") {
            const {
              subagents: [asked],
            } = yield* threads.getThreadProjection(
              task.thread.lineage.parentThreadId!,
            );
            yield* (yield* EventSink.EventSinkV2).write({
              events: [
                {
                  id: EventId.make("event:ended"),
                  type: "subagent.updated",
                  threadId: asked!.threadId,
                  ...(asked!.runId === null ? {} : { runId: asked!.runId }),
                  occurredAt: now,
                  payload: { ...asked!, status: "interrupted" },
                },
              ],
            });
          }
          const claiming = yield* run();
          yield* Deferred.succeed(asks, undefined);
          yield* Fiber.join(claiming);
          if (ownerAnswers) {
            // The rest of posting a message: it is counted in the chat and opens its answering time.
            yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1 WHERE chat_id = 'direct'`;
            yield* ownerSays("answer", "direct");
            const repo = yield* AvalonChatRepository.AvalonChatRepository;
            const chat = yield* repo.getChat({ orgId, chatId: AvalonChatId.make("direct") });
            const said = yield* repo.getMessage({
              orgId,
              messageId: AvalonMessageId.make("answer"),
            });
            yield* (yield* Floor.AvalonFloor).open(
              Option.getOrThrow(said),
              Option.getOrThrow(chat),
            );
            yield* wake("answer");
          }
          assert.deepStrictEqual(
            yield* sql`SELECT chat_id, body FROM avalon_messages
              WHERE author_kind <> 'human' AND status = 'posted' ORDER BY seq`,
            ["On it.", ...(ownerAnswers ? [question, "Archiving them."] : [])].map((body) => ({
              chat_id: "direct",
              body,
            })),
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE tag = 'task.finished'`,
            [{ state: "done" }],
          );
          const request = yield* projections.getRuntimeRequest(child!, requestId);
          assert.strictEqual(
            request?.status,
            how === "its task ended first" ? "pending" : "resolved",
          );
        }).pipe(
          Effect.scoped,
          Effect.provide(
            harnessWith(
              {
                onTurn: ({ threadId }) => Effect.suspend(() => onTurn(threadId)),
                holdRunning: (ordinal, threadId) =>
                  !threadId.startsWith(STORED_ID.prefix)
                    ? childWorks
                    : ordinal === 2 && ownerAnswers
                      ? asks
                      : undefined,
                replyText: (ordinal) =>
                  ["On it.", question, undefined, "Archiving them."][ordinal - 1],
              },
              Layer.merge(
                ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers)),
                DelegatedTaskQuestionReactor.layer,
              ),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers a steer the provider rejects once, in a run the same wake-up adopts", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      let onSteer: (input: {
        readonly providerTurnId: string;
      }) => Effect.Effect<void, ProviderAdapterSteerRunError> = () => Effect.void;
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        // The turn ends as the steer reaches the provider, which then refuses it.
        onSteer = (input) =>
          Effect.gen(function* () {
            const ended = yield* threads.streamDomainEvents.pipe(
              Stream.filter(
                (event) =>
                  event.type === "provider-turn.updated" &&
                  event.payload.id === input.providerTurnId &&
                  event.payload.completedAt !== null,
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.orDie,
              Effect.forkChild,
            );
            yield* Deferred.succeed(holdRunning, undefined);
            yield* Fiber.join(ended);
            return yield* new ProviderAdapterSteerRunError({
              driver: ProviderDriverKind.make("claudeAgent"),
              providerThreadId: ProviderThreadId.make("native-1"),
              providerTurnId: ProviderTurnId.make(input.providerTurnId),
            });
          });
        yield* queue.enqueue(yield* ownerSays("ask"));
        const running = yield* threads.streamDomainEvents.pipe(
          Stream.filter(
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        const fiber = yield* run();
        yield* Fiber.join(running);
        yield* queue.enqueue(yield* ownerSays("again"));
        yield* Fiber.join(fiber);
        const [wakeup, ...others] = yield* sql<{
          wakeupId: string;
          threadId: string;
          status: string;
        }>`SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status FROM avalon_wakeups`;
        assert.lengthOf(others, 0);
        assert.strictEqual(wakeup!.status, "completed");
        const wakeupId = AvalonWakeupId.make(wakeup!.wakeupId);
        const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
        assert.deepStrictEqual(
          runs.map((entry) => [entry.userMessageId, entry.status]),
          [
            [AvalonIdentity.wakeupMessageId(wakeupId), "completed"],
            [AvalonIdentity.steerMessageId(wakeupId, 1), "completed"],
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, wakeup_id FROM avalon_events ORDER BY event_id`,
          ["again", "ask"].map((id) => ({ event_id: id, state: "done", wakeup_id: wakeupId })),
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(harness({ holdRunning, onSteer: (input) => onSteer(input) })),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("queues two provider-declined steers as distinct next turns in order", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(yield* ownerSays("ask"));
        const fiber = yield* run();
        const [wake] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
        const ids = ["z-declined-first", "a-declined-second"];
        for (const [index, id] of ids.entries()) {
          const messageId = AvalonIdentity.steerMessageId(wake!.wakeupId, index + 1);
          yield* queue.enqueue({ ...(yield* ownerSays(id)), receivedAt: yield* DateTime.now });
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  (event.type === "run.created" || event.type === "run.updated") &&
                  event.payload.userMessageId === messageId &&
                  event.payload.status === "queued",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          yield* TestClock.adjust("1 second");
        }
        yield* Deferred.succeed(holdRunning, undefined);
        yield* Fiber.join(fiber);
        const runs = (yield* threads.getThreadProjection(wake!.threadId)).runs;
        assert.deepStrictEqual(
          runs.map((entry) => [entry.userMessageId, entry.status]),
          [
            [AvalonIdentity.wakeupMessageId(wake!.wakeupId), "completed"],
            ...ids.map((_, index) => [
              AvalonIdentity.steerMessageId(wake!.wakeupId, index + 1),
              "completed",
            ]),
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events`,
          ids.concat("ask").map(() => ({ state: "done" })),
        );
      }).pipe(
        Effect.provide(
          harness({
            holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined),
            onSteer: ({ providerTurnId }) =>
              Effect.fail(
                new ProviderAdapterSteerDeclinedError({
                  driver: ProviderDriverKind.make("claudeAgent"),
                  providerThreadId: ProviderThreadId.make("native-1"),
                  providerTurnId: ProviderTurnId.make(providerTurnId),
                }),
              ),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  // A server stop cuts the wake-up off before it cancels its queued steer; T3's restart then holds
  // that steer for a person, and the thread reads as busy for good unless recovery cancels it.
  it.effect.each([
    "once",
    "twice",
    "agent paused",
    "stop switch on",
    "fork ended",
    "killed",
  ] as const)(
    "a restart cancels a cut-off wake-up's held steer, and its messages wake once (stopped %s)",
    (stop) =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const runtime = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
          const runner = yield* WakeupRunner.WakeupRunner;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          const [wake] = yield* sql<{ wakeupId: AvalonWakeupId; threadId: ThreadId }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          const steerId = AvalonIdentity.steerMessageId(wake!.wakeupId, 1);
          yield* queue.enqueue({
            ...(yield* ownerSays("follow-up")),
            receivedAt: yield* DateTime.now,
          });
          yield* threads
            .streamStoredEventsFrom({ threadId: wake!.threadId, afterSequence: 0 })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  (event.type === "run.created" || event.type === "run.updated") &&
                  event.payload.userMessageId === steerId &&
                  event.payload.status === "queued",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          // The stop, in the server's order: T3 settles the run while it refuses new commands, the
          // wake-up is cut off, and the next start holds the queue for a person.
          yield* runtime.prepareForShutdown;
          yield* runtime.reconcile("shutdown");
          yield* Fiber.interrupt(fiber);
          yield* runtime.reconcile("startup");
          // A second stop before any repair, as a host an older build left stuck went through.
          if (stop === "twice") {
            yield* runtime.prepareForShutdown;
            yield* runtime.reconcile("shutdown");
            yield* runtime.reconcile("startup");
          }
          if (stop === "agent paused")
            yield* sql`UPDATE avalon_agents SET paused_at = '2026-11-08T00:00:00.000Z' WHERE agent_id = ${agentId}`;
          if (stop === "stop switch on")
            yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
            VALUES (${orgId}, 1, 0, 'owner')
            ON CONFLICT (org_id) DO UPDATE SET paused = 1, paused_at = 0, paused_by = 'owner'`;
          const steerOf = () =>
            threads
              .getThreadProjection(wake!.threadId)
              .pipe(Effect.map(({ runs }) => runs.find((one) => one.userMessageId === steerId)));
          assert.deepInclude(yield* steerOf(), { status: "queued", queueHeld: true });
          // A hard kill: the wake-up never cleaned up, and the run left held is its own.
          if (stop === "killed") {
            yield* sql`UPDATE avalon_wakeups SET status = 'running', ended_at = NULL, why_code = NULL,
              run_id = ${(yield* steerOf())!.id} WHERE wakeup_id = ${wake!.wakeupId}`;
            yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = ${wake!.wakeupId}`;
          }
          // A disposable fork ends with its turn, so its thread is no longer a lead's live one.
          if (stop === "fork ended") {
            yield* sql`UPDATE avalon_agent_threads SET ended_at = 1 WHERE thread_id = ${wake!.threadId}`;
            yield* sql`UPDATE avalon_leads SET thread_id = NULL WHERE agent_id = ${agentId}`;
          }
          // Up again, T3's worker runs the continuation the stop left pending, before Avalon's
          // recovery has looked: on a lead's thread it starts nothing.
          const root = (yield* threads.getThreadProjection(wake!.threadId)).runs.find(
            (one) => one.userMessageId === AvalonIdentity.wakeupMessageId(wake!.wakeupId),
          )!;
          yield* RestartContinuation.continueRestartedRun({
            threadId: wake!.threadId,
            sourceRunId: root.id,
          });
          yield* runner.recover;
          assert.strictEqual((yield* steerOf())?.status, "cancelled");
          // A second start finds nothing left to cancel.
          yield* runner.recover;
          if (stop === "fork ended") {
            yield* sql`UPDATE avalon_agent_threads SET ended_at = NULL WHERE thread_id = ${wake!.threadId}`;
            yield* sql`UPDATE avalon_leads SET thread_id = ${wake!.threadId} WHERE agent_id = ${agentId}`;
          }
          // Nothing runs on the thread until Avalon wakes the agent, and not while it's held back.
          assert.isTrue(
            (yield* threads.getThreadProjection(wake!.threadId)).runs.every(
              (one) => one.status === "cancelled",
            ),
          );
          // Held back, the messages wait in the queue; nothing is dropped.
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
            { state: "queued" },
            { state: "queued" },
          ]);
          if (stop === "agent paused") {
            assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
            yield* sql`UPDATE avalon_agents SET paused_at = NULL WHERE agent_id = ${agentId}`;
          }
          if (stop === "stop switch on")
            yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL`;
          yield* Fiber.join(yield* run());
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events ORDER BY event_id`, [
            { state: "done" },
            { state: "done" },
          ]);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups ORDER BY started_at, wakeup_id`,
            [{ status: "interrupted" }, { status: "completed" }],
          );
          // The steer never reached the provider; the one later turn saw both messages.
          const { runs, providerTurns } = yield* threads.getThreadProjection(wake!.threadId);
          assert.deepStrictEqual(
            runs.map((entry) => entry.status),
            ["cancelled", "cancelled", "completed"],
          );
          const steer = runs.find((entry) => entry.userMessageId === steerId)!;
          assert.isFalse(providerTurns.some((turn) => turn.runAttemptId === steer.activeAttemptId));
        }).pipe(
          Effect.provide(
            harness({
              holdRunning: (ordinal) => (ordinal === 1 ? holdRunning : undefined),
              onSteer: ({ providerTurnId }) =>
                Effect.fail(
                  new ProviderAdapterSteerDeclinedError({
                    driver: ProviderDriverKind.make("claudeAgent"),
                    providerThreadId: ProviderThreadId.make("native-1"),
                    providerTurnId: ProviderTurnId.make(providerTurnId),
                  }),
                ),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("answers the queued steer when completion wins against Stop", () =>
    Effect.gen(function* () {
      const firstRun = yield* Deferred.make<{ threadId: ThreadId; runId: RunId }>();
      const finishFirst = yield* Deferred.make<void>();
      const holdInterrupt = yield* Deferred.make<void>();
      const followupRunning = yield* Deferred.make<void>();
      const adopted = yield* Deferred.make<void>();
      const finishFollowup = yield* Deferred.make<void>();
      const initialReply = "The original invoice is ready.";
      const followupReply = "I also updated the billing address.";
      const waiter = Layer.effect(
        ThreadManagement.ThreadManagementService,
        Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
          ...threads,
          sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) =>
            threads.sendToThread(input.mode === "steer" ? { ...input, mode: "queue" } : input),
          waitForThread: (input: Parameters<typeof threads.waitForThread>[0]) =>
            Effect.gen(function* () {
              const root = yield* Deferred.await(firstRun);
              if (input.runId !== root.runId) yield* Deferred.succeed(adopted, undefined);
              const result = yield* threads.waitForThread(input);
              if (input.runId === root.runId) yield* Deferred.await(followupRunning);
              return result;
            }),
        })),
      );
      yield* Effect.gen(function* () {
        yield* privateRequest("first");
        const sql = yield* SqlClient.SqlClient;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const stop = yield* AvalonStop.AvalonStop;
        yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));

        const wake = yield* run();
        const { threadId, runId } = yield* Deferred.await(firstRun);
        const [row] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        const wakeupId = row!.wakeupId;
        const persistedRun = Effect.fn("test.persistedRun")(function* (
          matches: (candidate: OrchestrationV2Run) => boolean,
        ) {
          return yield* threads.streamStoredEventsFrom({ threadId, afterSequence: 0 }).pipe(
            Stream.filterMap(({ event }) =>
              (event.type === "run.created" || event.type === "run.updated") &&
              matches(event.payload)
                ? Result.succeed(event.payload)
                : Result.failVoid,
            ),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
        });
        yield* persistedRun(
          (candidate) => candidate.id === runId && candidate.status === "running",
        );
        const followup = yield* ownerSays("follow-up", "direct");
        yield* sql`UPDATE avalon_chats SET last_seq = (SELECT MAX(seq) FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = 'direct')
          WHERE org_id = ${orgId} AND chat_id = 'direct'`;
        yield* queue.enqueue(followup);
        const queued = yield* persistedRun(
          (candidate) =>
            candidate.userMessageId === AvalonIdentity.steerMessageId(wakeupId, 1) &&
            candidate.status === "queued",
        );
        assert.deepStrictEqual(
          yield* stop.interrupt(
            [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
            {
              orgId,
              wakeupId,
            },
          ),
          { interrupted: true },
        );
        assert.strictEqual(yield* AvalonStop.requestedStopRun(orgId, wakeupId), runId);
        yield* Deferred.succeed(finishFirst, undefined);
        yield* persistedRun(
          (candidate) => candidate.id === runId && candidate.status === "completed",
        );
        yield* Deferred.succeed(holdInterrupt, undefined);
        yield* persistedRun(
          (candidate) => candidate.id === queued.id && candidate.status === "running",
        );

        yield* Deferred.succeed(followupRunning, undefined);
        // Keep the follow-up open until the waiter adopts it or the wake-up closes.
        yield* Effect.raceFirst(Deferred.await(adopted), Fiber.join(wake));
        yield* Deferred.succeed(finishFollowup, undefined);
        yield* worker.drain();
        yield* Fiber.join(wake);

        assert.deepStrictEqual(
          yield* sql`SELECT author_kind, body FROM avalon_messages
            WHERE org_id = ${orgId} AND chat_id = 'direct' AND author_kind <> 'human' ORDER BY seq`,
          [
            { author_kind: "agent", body: initialReply },
            { author_kind: "agent", body: followupReply },
          ],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT state, wakeup_id, replied_at IS NOT NULL AS answered FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = 'follow-up' ORDER BY event_id`,
          [{ state: "done", wakeup_id: wakeupId, answered: 1 }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              beforeTurn: ({ runOrdinal, threadId, runId }) =>
                runOrdinal === 1
                  ? Deferred.succeed(firstRun, { threadId, runId }).pipe(Effect.asVoid)
                  : Effect.void,
              holdInterrupt,
              holdRunning: (ordinal) => [finishFirst, finishFollowup][ordinal - 1],
              replyText: (ordinal) => [initialReply, followupReply][ordinal - 1],
            },
            Layer.mergeAll(waiter, ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a Stop also ends a steer that started a run of its own as it was tapped", () =>
    Effect.gen(function* () {
      const firstRun = yield* Deferred.make<{ threadId: ThreadId; runId: RunId }>();
      const wakeupOf = yield* Deferred.make<AvalonWakeupId>();
      const finishFirst = yield* Deferred.make<void>();
      const finishLate = yield* Deferred.make<void>();
      const lateRunning = yield* Deferred.make<void>();
      // The steer lands after the stopped run ended and before the wake-up looks for what follows.
      const waiter = Layer.effect(
        ThreadManagement.ThreadManagementService,
        Effect.map(ThreadManagement.ThreadManagementService, (threads) => ({
          ...threads,
          waitForThread: (input: Parameters<typeof threads.waitForThread>[0]) =>
            Effect.gen(function* () {
              const result = yield* threads.waitForThread(input);
              const root = yield* Deferred.await(firstRun);
              if (input.runId !== root.runId || (yield* Deferred.isDone(lateRunning)))
                return result;
              const wakeupId = yield* Deferred.await(wakeupOf);
              yield* threads
                .sendToThread({
                  commandId: CommandId.make("late-steer"),
                  projectId: input.projectId,
                  threadId: root.threadId,
                  messageId: MessageId.make(AvalonIdentity.steerMessageId(wakeupId, 1)),
                  text: "One more thing.",
                  attachments: [],
                  mode: "steer",
                  createdBy: "system",
                  creationSource: "server",
                })
                .pipe(Effect.orDie);
              yield* Deferred.await(lateRunning);
              return result;
            }),
        })),
      );
      yield* Effect.gen(function* () {
        yield* privateRequest("first");
        const sql = yield* SqlClient.SqlClient;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const stop = yield* AvalonStop.AvalonStop;
        yield* stop.attach(yield* AvalonStop.makeFanOut(Option.none()));
        const wake = yield* run();
        const { threadId, runId } = yield* Deferred.await(firstRun);
        const [row] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE org_id = ${orgId} ORDER BY wakeup_id`;
        yield* threads.streamStoredEventsFrom({ threadId, afterSequence: 0 }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "run.updated" &&
              event.payload.id === runId &&
              event.payload.status === "running",
          ),
          Stream.runHead,
        );
        yield* Deferred.succeed(wakeupOf, row!.wakeupId);
        assert.deepStrictEqual(
          yield* stop.interrupt(
            [{ _tag: "person", orgId, personId: AvalonPersonId.make("owner") }],
            { orgId, wakeupId: row!.wakeupId },
          ),
          { interrupted: true },
        );
        yield* Fiber.join(wake);
        yield* worker.drain();
        const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
        assert.deepStrictEqual(
          runs.map((one) => one.status),
          ["interrupted", "interrupted"],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              beforeTurn: ({ runOrdinal, threadId, runId }) =>
                runOrdinal === 1
                  ? Deferred.succeed(firstRun, { threadId, runId }).pipe(Effect.asVoid)
                  : Deferred.succeed(lateRunning, undefined).pipe(Effect.asVoid),
              holdRunning: (ordinal) => [finishFirst, finishLate][ordinal - 1],
            },
            Layer.mergeAll(waiter, ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
          ),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "answers a message whose steer never reached the thread in exactly one later wake-up",
    () =>
      Effect.gen(function* () {
        const holdRunning = yield* Deferred.make<void>();
        const steering = yield* Deferred.make<void>();
        const fixture = { holdRunning, steering, steerFails: true };
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(yield* ownerSays("ask"));
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const fiber = yield* run();
          yield* Fiber.join(running);
          yield* queue.enqueue(yield* ownerSays("again"));
          yield* Deferred.await(steering);
          yield* Deferred.succeed(holdRunning, undefined);
          yield* Fiber.join(fiber);
          const [first] = yield* sql<{ wakeupId: string; threadId: string }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId" FROM avalon_wakeups`;
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
            [
              { event_id: "again", state: "queued" },
              { event_id: "ask", state: "done" },
            ],
          );
          yield* Fiber.join(yield* run());
          const wakeups = yield* sql<{ wakeupId: string; status: string }>`
          SELECT wakeup_id AS "wakeupId", status FROM avalon_wakeups ORDER BY started_at, wakeup_id`;
          assert.deepStrictEqual(
            wakeups.map((entry) => entry.status),
            ["completed", "completed"],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, wakeup_id FROM avalon_events WHERE state = 'done' ORDER BY event_id`,
            [
              { event_id: "again", wakeup_id: wakeups[1]!.wakeupId },
              { event_id: "ask", wakeup_id: first!.wakeupId },
            ],
          );
          const runs = (yield* threads.getThreadProjection(ThreadId.make(first!.threadId))).runs;
          assert.isFalse(
            runs.some((entry) => entry.userMessageId.startsWith(STORED_ID.steerMsg)),
            "no steer reached the thread",
          );
          assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
        }).pipe(Effect.scoped, Effect.provide(harness(fixture)));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "adopts a steer that lands after the turn, and lets its Avalon tool calls through",
    () =>
      Effect.gen(function* () {
        const wholeThreadReads: Array<ThreadId> = [];
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        const steering = yield* Deferred.make<void>();
        const calls: Array<string> = [];
        let check: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sql = yield* SqlClient.SqlClient;
          const services = yield* Effect.context<
            AvalonIdentity.AvalonIdentity | McpSessionRegistry.McpSessionRegistry
          >();
          check = (threadId) =>
            resolveAgent(threadId).pipe(
              Effect.provideContext(services),
              Effect.match({
                onFailure: (error) => calls.push(error.message),
                onSuccess: () => calls.push("allowed"),
              }),
            );
          yield* queue.enqueue(yield* ownerSays("ask"));
          const fiber = yield* run();
          yield* Deferred.await(entered);
          // The turn has not started streaming, so the steer cannot join it.
          yield* queue.enqueue(yield* ownerSays("again"));
          yield* Deferred.await(steering);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(fiber);
          assert.deepStrictEqual(
            wholeThreadReads,
            [],
            "the wake-up read no thread's whole history",
          );
          const [wakeup, ...others] = yield* sql<{
            wakeupId: string;
            threadId: string;
            status: string;
          }>`
          SELECT wakeup_id AS "wakeupId", thread_id AS "threadId", status FROM avalon_wakeups ORDER BY wakeup_id`;
          assert.lengthOf(others, 0);
          assert.strictEqual(wakeup!.status, "completed");
          const wakeupId = AvalonWakeupId.make(wakeup!.wakeupId);
          const runs = (yield* threads.getThreadProjection(ThreadId.make(wakeup!.threadId))).runs;
          assert.deepStrictEqual(
            runs.map((entry) => [entry.userMessageId, entry.status]),
            [
              [AvalonIdentity.wakeupMessageId(wakeupId), "completed"],
              [AvalonIdentity.steerMessageId(wakeupId, 1), "completed"],
            ],
          );
          // Both runs' Avalon MCP calls resolve to the lead; before adoption the second was refused.
          assert.deepStrictEqual(calls, ["allowed", "allowed"]);
          assert.deepStrictEqual(
            yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
            [
              { event_id: "again", state: "done" },
              { event_id: "ask", state: "done" },
            ],
          );
        }).pipe(
          Effect.provide(
            harness({
              entered,
              hold,
              steering,
              onTurn: ({ threadId }) => check(threadId),
              wholeThreadReads,
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  // One turn at a time keeps main's rule: the agent's last thread. With more, each direct chat's
  // own threads count, so a cleared lead pointer no longer hides an unfinished provider turn.
  it.effect.each(["direct", "team_group"] as const)(
    "defers claims in a %s chat while an interrupted run's provider turn is unfinished",
    (kind) =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        if (kind === "direct")
          yield* sql`UPDATE avalon_chats SET kind = 'direct', direct_key = 'owner:lead'
          WHERE org_id = ${orgId} AND chat_id = 'owner-chat'`;
        yield* queue.enqueue(event("first"));
        yield* Fiber.join(yield* run());
        const threads = yield* ThreadManagement.ThreadManagementService;
        const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
        const projection = yield* threads.getThreadProjection(ThreadId.make(lead!.thread_id));
        const sink = yield* EventSink.EventSinkV2;
        const turn = projection.providerTurns[0]!;
        const occurredAt = yield* DateTime.now;
        yield* sink.write({
          events: [
            {
              id: EventId.make("unfinished-run"),
              type: "run.updated",
              threadId: projection.thread.id,
              occurredAt,
              payload: { ...projection.runs[0]!, status: "interrupted" },
            },
            {
              id: EventId.make("unfinished-turn"),
              type: "provider-turn.updated",
              threadId: projection.thread.id,
              occurredAt,
              payload: { ...turn, status: "running", completedAt: null },
            },
          ],
        });
        if (kind === "direct")
          yield* sql`UPDATE avalon_leads SET thread_id = NULL WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* queue.enqueue(event("next"));
        const deferred = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
        yield* TestClock.adjust("60 seconds");
        yield* Fiber.join(deferred);
        assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
          { status: "completed" },
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'next'`,
          [{ state: "queued", attempts: 0 }],
        );
        yield* sink.write({
          events: [
            {
              id: EventId.make("finished-turn"),
              type: "provider-turn.updated",
              threadId: projection.thread.id,
              occurredAt: yield* DateTime.now,
              payload: turn,
            },
          ],
        });
        yield* Fiber.join(yield* run());
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_wakeups`, 2);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect.each(["MemorySyncConflict", "MemoryCheckoutInvalid"] as const)(
    "fails and backs off %s without launching a provider",
    (tag) =>
      Effect.gen(function* () {
        const error =
          tag === "MemorySyncConflict"
            ? new Memory.MemorySyncConflict({ orgId, operation: "sync", reason: "fixture" })
            : new Memory.MemoryCheckoutInvalid({ orgId, operation: "checkout", reason: "fixture" });
        let notified = 0;
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          yield* queue.enqueue(event("memory-failure"));
          const result = yield* Fiber.await(yield* run());
          assert.strictEqual(result._tag, "Failure");
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
            { state: "queued", attempts: 1 },
          ]);
          assert.deepStrictEqual(yield* sql`SELECT status, thread_id FROM avalon_wakeups`, [
            { status: "failed", thread_id: null },
          ]);
          assert.strictEqual(notified, tag === "MemoryCheckoutInvalid" ? 1 : 0);
        }).pipe(
          Effect.provide(
            harness({ prepare: () => Effect.fail(error) }).pipe(
              Layer.provide(
                Layer.succeed(WakeupRunner.AvalonWakeupHooks, {
                  memoryCheckoutInvalid: () =>
                    Effect.sync(() => {
                      notified++;
                    }),
                }),
              ),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["released", "shared", "releasing"] as const)(
    "expires retired leads' queued events and ends their durable thread registration (%s)",
    (outcome) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const hold = yield* Deferred.make<void>();
        const releaseEntered = yield* Deferred.make<void>();
        const releaseHold = yield* Deferred.make<void>();
        const releaseDone = yield* Deferred.make<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          yield* queue.enqueue(event("first"));
          const active = yield* run();
          yield* Deferred.await(entered);
          yield* queue.enqueue(event("retired"));
          const identity = yield* AvalonIdentity.AvalonIdentity;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
          const [lead] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          const threadId = ThreadId.make(lead!.thread_id);
          const projection = yield* threads.getThreadProjection(threadId);
          const credentials = yield* McpSessionRegistry.McpSessionRegistry;
          const issued = yield* credentials.issue({
            threadId,
            providerInstanceId: ProviderInstanceId.make("codex"),
          });
          const token = issued.config.authorizationHeader.slice(7);
          const caller = yield* credentials.resolve(token);
          assert.isDefined(caller);
          yield* identity.resolveAgent(caller!);
          yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-08T00:00:00.000Z' WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          let stops = 0;
          let again = false;
          const retiringRunner = yield* WakeupRunner.WakeupRunner.pipe(
            Effect.provide(Layer.fresh(WakeupRunner.layer)),
            Effect.provideService(ThreadManagement.ThreadManagementService, {
              ...threads,
              forceStopThread: Effect.fn("test.forceStopThread")(function* (input) {
                stops++;
                const result = yield* threads.forceStopThread(input);
                if (!again) assert.strictEqual(result.outcome, stops === 1 ? outcome : "released");
                return result;
              }),
            }),
            Effect.provideService(AvalonIdentity.AvalonIdentity, {
              ...identity,
              endAgentThread: Effect.fn("test.endAgentThread")(function* (
                input: Parameters<typeof identity.endAgentThread>[0],
              ) {
                const projection = yield* threads
                  .getThreadProjection(input.threadId)
                  .pipe(Effect.orDie);
                assert.isTrue(identity.isAgentThread(input.threadId));
                for (const providerThread of projection.providerThreads)
                  if (providerThread.providerSessionId !== null)
                    assert.strictEqual(
                      yield* sessions.isLive(providerThread.providerSessionId),
                      outcome === "shared",
                    );
                return yield* identity.endAgentThread(input);
              }),
            }),
          );
          const firstPass = yield* retiringRunner.runOnce(orgId, agentId).pipe(Effect.forkChild);
          if (outcome === "releasing") {
            yield* Deferred.await(releaseEntered);
            yield* TestClock.adjust("10 seconds");
          }
          yield* Fiber.join(firstPass);
          assert.strictEqual(identity.isAgentThread(threadId), outcome === "releasing");
          if (outcome === "releasing") {
            assert.isTrue(identity.isAgentThread(threadId));
            assert.lengthOf(
              yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL`,
              1,
            );
            yield* Deferred.succeed(releaseHold, undefined);
            yield* Deferred.await(releaseDone);
          }
          yield* retiringRunner.runOnce(orgId, agentId);
          assert.strictEqual(stops, outcome === "releasing" ? 2 : 1);
          if (outcome === "shared") {
            assert.isTrue(
              yield* sessions.isLive(projection.providerThreads[0]!.providerSessionId!),
            );
            assert.isDefined(yield* credentials.resolve(token));
            const denied = yield* identity.resolveAgent(caller!).pipe(Effect.flip);
            assert.propertyVal(denied, "reason", "not_allowed");
            assert.strictEqual(denied.message, "Avalon Flow agent thread is not active.");
          }
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(active);
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'retired'`,
            [{ state: "expired" }],
          );
          assert.strictEqual(
            (yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL AND org_id = ${orgId}`)
              .length,
            0,
          );
          assert.strictEqual((yield* sql`SELECT 1 FROM avalon_wakeups`).length, 1);
          if (outcome === "releasing") return;
          // Restored, its next turn starts a fresh thread, since the ended one can't be
          // registered again, and the same runner retires it again on a second retirement.
          yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* queue.enqueue(event("restored"));
          yield* TestClock.adjust("20 seconds");
          yield* retiringRunner.runOnce(orgId, agentId);
          const [fresh] = yield* sql<{ thread_id: string }>`SELECT thread_id FROM avalon_leads`;
          assert.notStrictEqual(fresh?.thread_id, threadId);
          assert.deepStrictEqual(
            yield* sql`SELECT state FROM avalon_events WHERE event_id = 'restored'`,
            [{ state: "done" }],
          );
          again = true;
          yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-09T00:00:00.000Z' WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* retiringRunner.runOnce(orgId, agentId);
          assert.strictEqual(
            (yield* sql`SELECT 1 FROM avalon_agent_threads WHERE ended_at IS NULL AND org_id = ${orgId}`)
              .length,
            0,
          );
        }).pipe(
          Effect.provide(
            harness({
              entered,
              hold,
              ...(outcome === "shared" ? { sharedWith: [ThreadId.make("sibling")] } : {}),
              ...(outcome === "releasing" ? { releaseEntered, releaseHold, releaseDone } : {}),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["another organization", "the same lead"] as const)(
    "recovers a wake-up for %s while keeping a 45-minute active run claimed until completion",
    (other) =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const holdRunning = yield* Deferred.make<void>();
        const work = yield* Queue.unbounded<void>();
        yield* Effect.gen(function* () {
          yield* seed;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const sql = yield* SqlClient.SqlClient;
          const wakeupId = AvalonWakeupId.make("recovery-active");
          yield* queue.enqueue(event("active"));
          yield* TestClock.adjust("20 seconds");
          yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
          const launch = yield* ThreadLaunch.ThreadLaunchService;
          const sent = yield* launch.launch({
            commandId: CommandId.make(`${STORED_ID.wakeup}${wakeupId}`),
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            title: "Lead",
            modelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "claude-opus-4-6",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make(`${STORED_ID.wakeupMsg}${wakeupId}`),
              text: "Wake up",
              attachments: [],
            },
            createdBy: "system",
            creationSource: "server",
          });
          yield* sql`UPDATE avalon_leads SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          yield* sql`UPDATE avalon_wakeups SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
          yield* Deferred.await(entered);
          yield* toolCall(work, sent.threadId);
          for (let i = 0; i < 9; i++) {
            yield* TestClock.adjust("5 minutes");
            yield* toolCall(work, sent.threadId);
          }
          const sameLead = other === "the same lead";
          const otherOrgId = sameLead ? orgId : "other-org";
          const otherAgentId = sameLead ? agentId : "other-lead";
          if (!sameLead) {
            yield* sql`INSERT INTO avalon_orgs VALUES ('other-org', 'Other', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
              VALUES ('other-owner', 'other-org', 'owner', 'Owner', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
              VALUES ('other-lead', 'other-org', 'Lead', 'lead', 'other-owner', '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
              VALUES ('other-chat', 'other-org', 'team_group', 0, '2026-11-08T00:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
              SELECT 'other-lead', 'other-org', 'Lead', 0, models_json, '[]', 'other-chat' FROM avalon_leads WHERE agent_id = ${agentId}`;
          }
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
            VALUES ('other-abandoned', ${otherOrgId}, ${otherAgentId}, 'test', 0, 'running', '[]')`;
          const reconciled = yield* Deferred.make<void>();
          const runner = yield* WakeupRunner.WakeupRunner.pipe(
            Effect.provide(Layer.fresh(WakeupRunner.layer)),
            Effect.provideService(AvalonEventQueue.AvalonEventQueue, {
              ...queue,
              requeueUnfinished: Effect.fn("test.requeueUnfinished")(function* (org, wakeup) {
                const count = yield* queue.requeueUnfinished(org, wakeup);
                yield* Deferred.succeed(reconciled, undefined);
                return count;
              }),
            }),
          );
          const recovered = yield* runner.recover.pipe(Effect.forkChild);
          yield* Deferred.await(reconciled);
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = 'other-abandoned'`,
            [{ status: "interrupted" }],
          );
          yield* TestClock.adjust("1 second");
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
            [{ status: "running" }],
          );
          yield* sql`DELETE FROM avalon_wakeups WHERE wakeup_id = 'other-abandoned'`;
          if (sameLead) {
            yield* runner.recover;
            assert.deepStrictEqual(
              yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
              [{ status: "running" }],
            );
          }
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [
            { state: "claimed" },
          ]);
          assert.isUndefined(recovered.pollUnsafe());
          yield* Deferred.succeed(holdRunning, undefined);
          yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
          yield* Fiber.join(recovered);
          assert.deepStrictEqual(yield* sql`SELECT status FROM avalon_wakeups`, [
            { status: "completed" },
          ]);
          yield* runner.recover;
          assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state: "done" }]);
        }).pipe(Effect.provide(harness({ entered, holdRunning, work })));
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("launches other leads while the org loop still waits on a recovered run", () =>
    Effect.gen(function* () {
      const holdRunning = yield* Deferred.make<void>();
      const enteredThreads = yield* Queue.unbounded<ThreadId>();
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const sql = yield* SqlClient.SqlClient;
        const wakeupId = AvalonWakeupId.make("left-running");
        yield* queue.enqueue(event("recovered"));
        yield* TestClock.adjust("20 seconds");
        // A wake-up a previous process left running, its provider run still going.
        yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
        const sent = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
          commandId: CommandId.make(`${STORED_ID.wakeup}${wakeupId}`),
          projectId: ProjectId.make(`${STORED_ID.prefix}org`),
          title: "Lead",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus-4-6",
          },
          runtimeMode: "full-access",
          interactionMode: "default",
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId: MessageId.make(`${STORED_ID.wakeupMsg}${wakeupId}`),
            text: "Wake up",
            attachments: [],
          },
          createdBy: "system",
          creationSource: "server",
        });
        yield* sql`UPDATE avalon_leads SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
        yield* sql`UPDATE avalon_wakeups SET thread_id = ${sent.threadId} WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
        assert.strictEqual(yield* Queue.take(enteredThreads), sent.threadId);
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          SELECT 'lead-z', org_id, display_name, role, owner_person_id, created_at FROM avalon_agents WHERE agent_id = 'lead'`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          SELECT 'lead-z', org_id, name, level_since, models_json, worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = 'lead'`;
        yield* queue.enqueue({ ...event("other"), agentId: AvalonAgentId.make("lead-z") });
        yield* (yield* WakeupRunner.WakeupRunner).start;
        yield* TestClock.adjust("20 seconds");
        assert.notStrictEqual(yield* Queue.take(enteredThreads), sent.threadId);
        assert.deepStrictEqual(
          yield* sql`SELECT agent_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY agent_id`,
          [{ agent_id: "lead" }, { agent_id: "lead-z" }],
        );
      }).pipe(
        Effect.provide(
          harness({
            holdRunning,
            onTurn: ({ threadId }) => Queue.offer(enteredThreads, threadId).pipe(Effect.asVoid),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "releases an organization paused during the quiet window without consuming an attempt",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        const sql = yield* SqlClient.SqlClient;
        yield* queue.enqueue(event("paused"));
        const fiber = yield* runner.runOnce(orgId, agentId).pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by) VALUES (${orgId}, 1, 1000, 'owner')`;
        yield* TestClock.adjust("19 seconds");
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(yield* sql`SELECT state, attempts FROM avalon_events`, [
          { state: "queued", attempts: 0 },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT status, thread_id FROM avalon_wakeups`, [
          { status: "released", thread_id: null },
        ]);
        yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL WHERE org_id = ${orgId}`;
        yield* Fiber.join(yield* run());
        assert.deepStrictEqual(yield* sql`SELECT state FROM avalon_events`, [{ state: "done" }]);
      }).pipe(Effect.provide(harness()), provideDeterministicTestRuntime),
  );

  it.effect("keeps an org loop alive after a one-shot defect", () =>
    Effect.gen(function* () {
      const failed = yield* Deferred.make<void>();
      const continued = yield* Deferred.make<void>();
      let calls = 0;
      yield* Effect.gen(function* () {
        yield* seed;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const runner = yield* WakeupRunner.WakeupRunner;
        yield* runner.start;
        yield* queue.enqueue(event("defect"));
        yield* TestClock.adjust("20 seconds");
        yield* Deferred.await(failed);
        yield* queue.enqueue(event("after-defect"));
        yield* TestClock.adjust("21 seconds");
        yield* Deferred.await(continued);
        assert.strictEqual(calls, 2);
      }).pipe(
        Effect.provide(
          harness({
            prepare: () =>
              Effect.gen(function* () {
                if (++calls === 1) {
                  yield* Deferred.succeed(failed, undefined);
                  return yield* Effect.die("one-shot defect");
                }
                yield* Deferred.succeed(continued, undefined);
                return yield* Effect.never;
              }),
          }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );
});
