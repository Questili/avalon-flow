import { assert, describe, it } from "@effect/vitest";
import {
  AvalonWakeupId,
  AvalonAskId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, MessageId, NodeId, ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as ChatService from "../chat/AvalonChatService.ts";
import * as ReplyBridge from "../reply/AvalonReplyBridge.ts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import { AvalonCacheSessions } from "../host/cacheSessions.ts";
import * as Memory from "../memory/Memory.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as AvalonLeadRegistry from "./AvalonLeadRegistry.ts";
import { SESSION_REFUSAL } from "./Audience.ts";
import { fullSessionRefusal } from "./AgentSession.ts";
import {
  inheritOutside,
  markOutside,
  outsideRead,
  outsideStamp,
  OUTSIDE_TOOLS,
  outsideToolAllowed,
} from "./OutsideContent.ts";
import { recordUse } from "../host/cacheParts.ts";
import { wakeEvent } from "./ChatWake.ts";
import * as TaskWake from "./TaskWake.ts";
import { BILLS_THREAD_PREFIX } from "./billsOnly.ts";
import * as WakeupRunner from "./WakeupRunner.ts";
import { AvalonSessionContext, AvalonSessionFileProbe } from "./turn/sessionContext.ts";
import * as SessionCompaction from "../host/sessionCompaction.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as DateTime from "effect/DateTime";
import {
  laneMessage,
  ownerSays,
  run,
  seedCarry,
  harborviewChanged,
  wake,
  orgId,
  agentId,
  event,
  selection,
} from "./WakeupRunner.testkit.ts";
import {
  provideDeterministicTestRuntime,
  harnessWith,
  taskNotice,
  chatLayers,
  readCarryHook,
  carryServices,
  carryHarness,
  OLD_RULE,
  seedCarryRoom,
  carryRows,
  carryProjection,
  carriedSend,
  forkPrefix,
  forkEvent,
  outsideFixture,
} from "./WakeupRunner.suite.testkit.ts";

describe("WakeupRunner (lanes)", () => {
  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s after a throwaway outside wake, once the parent is cold, costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        let broken = false;
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Warm: the outside wake would copy, but its preparation breaks once.
          yield* TestClock.adjust("50 minutes");
          broken = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          broken = false;
          const outside = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Past the hour since the parent's last request; the throwaway never read that session.
          yield* TestClock.adjust("12 minutes");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            outside: {
              throwaway: outside.threadId.startsWith(forkPrefix),
              sent: outside.sent,
              reason: outside.reason,
            },
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            carryHarness(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionFork: fork, ...OLD_RULE },
                toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
                beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
              },
              undefined,
              undefined,
              Layer.succeed(AvalonSessionFileProbe, {
                present: () =>
                  broken ? Effect.die("fixture preparation broke") : Effect.succeed(true),
              }),
            ),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        const all = JSON.stringify({ today, forked });
        assert.isFalse(today.outside.throwaway, all);
        assert.include(
          forked.outside,
          { throwaway: true, sent: "fresh", reason: "fork_prepare" },
          all,
        );
        // Today the outside read reset the chat, so the late wake sends the fresh briefing. Carrying
        // or copying the cold parent re-writes its old briefing and conversation instead.
        assert.strictEqual(forked.later.sent, today.later.sent, all);
      });
    },
  );

  // pass-xon-3 probe: the outside wake's request is refused before any frame (overloaded after
  // the CLI's own retries). Nothing read the parent's prefix after its own last turn, so its cache
  // ends an hour after that turn, whichever road the wake took.
  it.effect.each(["a person's wake", "an outside wake"] as const)(
    "%s after an outside wake refused before any frame costs no more than today",
    (late) => {
      const fixture = outsideFixture();
      const road = (fork: boolean) => {
        let sessions: AvalonSessionContext["Service"];
        let refused = false;
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          // A small conversation: 3,000 tokens past the session's first request.
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
            WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Warm: the outside wake copies on ON and runs on the parent today; its request is refused.
          yield* TestClock.adjust("50 minutes");
          refused = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          refused = false;
          const outside = (yield* carryRows).at(-1)!;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
            WHERE kind = 'turn'`;
          // Past the hour since the parent's last request; the refused request read nothing.
          yield* TestClock.adjust("12 minutes");
          if (late === "a person's wake") yield* wake("tidewater-later");
          else {
            yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-later"));
            yield* Fiber.join(yield* run());
          }
          const later = (yield* carryRows).at(-1)!;
          return {
            outside: {
              copy: outside.threadId.startsWith(forkPrefix),
              sent: outside.sent,
              status: outside.status,
              requested: outside.lastRequestAt !== null,
            },
            later: { sent: later.sent, reason: later.reason, gapMs: later.gapMs },
          };
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionCarry: true, avalonSessionFork: fork, ...OLD_RULE },
                toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
                beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
                get failed() {
                  return refused;
                },
              },
              carryServices(),
            ),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        const today = yield* road(false);
        const forked = yield* road(true);
        const all = JSON.stringify({ today, forked });
        assert.isFalse(today.outside.copy, all);
        assert.include(
          forked.outside,
          { copy: true, sent: "fork", status: "failed", requested: true },
          all,
        );
        // Today the outside wake resets the chat, so the late wake sends the fresh briefing, which
        // reads the shared opening. Carrying or copying the parent re-writes its whole history cold.
        assert.strictEqual(forked.later.sent, today.later.sent, all);
      });
    },
  );

  it.effect(
    "a cold parent's fresh start after a copy, under the old rule, carries no outside marks",
    () => {
      const fixture = outsideFixture();
      let sessions: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        sessions = yield* AvalonSessionContext;
        yield* wake("tidewater-first");
        yield* wake("tidewater-work");
        const [first, work] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 36000 WHERE wakeup_id = ${work!.wakeupId}`;
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
        yield* Fiber.join(yield* run());
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork" });
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* TestClock.adjust("2 hours");
        yield* wake("tidewater-later");
        const later = (yield* carryRows).at(-1)!;
        assert.include(later, { sent: "fresh", reason: "copied_cold", threadId: work!.threadId });
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: later.wakeupId }));
        assert.notOk(yield* outsideStamp({ orgId, wakeupId: later.wakeupId }));
        const sent = carriedSend(yield* carryProjection).text ?? "";
        assert.notInclude(sent, "SENTINEL-JUNIPER-7731");
        // A clean turn after it carries as usual.
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
        yield* wake("tidewater-again");
        assert.include((yield* carryRows).at(-1)!, { sent: "carried" });
      }).pipe(
        Effect.provide(
          carryHarness({
            prepare: fixture.prepare,
            toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
            beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            settings: OLD_RULE,
          }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "with copying off, rows an earlier copy left change no carry, compaction or text",
    () => {
      const fixture = outsideFixture();
      const road = (copyRows: boolean, context: number) => {
        let sessions: AvalonSessionContext["Service"];
        return Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          sessions = yield* AvalonSessionContext;
          yield* wake("tidewater-first");
          yield* wake("tidewater-work");
          const [first, work] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
          WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = ${context}, cache_part = 'parent-part'
          WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
          WHERE kind = 'turn'`;
          const last = work!.lastRequestAt!;
          yield* sql`INSERT INTO avalon_cache_parts VALUES ('parent-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${last}, ${last})`;
          if (copyRows) {
            // What a copy made while the host had copying on: its thread and its sent turn.
            const at = last + 60_000;
            yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, chat_id, started_at, ended_at)
            VALUES (${`${STORED_ID.prefix}owner-fork:earlier`}, ${orgId}, ${agentId}, 'direct',
              ${DateTime.formatIso(DateTime.makeUnsafe(at))}, ${DateTime.formatIso(DateTime.makeUnsafe(at))})`;
            yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at,
              status, event_ids, kind, thread_id, last_request_at, carry_json)
            VALUES ('earlier-copy', ${orgId}, ${agentId}, ${selection.model}, ${at}, ${at}, 'completed',
              '[]', 'turn', ${`${STORED_ID.prefix}owner-fork:earlier`}, ${at},
              '{"sent":"fork","outsideAtBuild":true,"carriedFrom":"parent"}')`;
          }
          yield* TestClock.adjust("52 minutes");
          let requests = 0;
          yield* SessionCompaction.check({
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: Effect.fn("test.compact")(function* (_candidate, _session, stillDue) {
              assert.isTrue(yield* stillDue);
              requests++;
              return {
                status: "completed" as const,
                summary: "OFF-PARITY summary of the work.",
                usage: { read: 36000, written: 34, input: 5, output: 310, cost: 0.012 },
              };
            }),
          });
          yield* TestClock.adjust("2 hours");
          yield* wake("tidewater-later");
          const later = (yield* carryRows).at(-1)!;
          return {
            compactions: requests,
            later: { sent: later.sent, reason: later.reason, threadId: later.threadId },
            text: carriedSend(yield* carryProjection).text,
          };
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: fixture.prepare,
              settings: { avalonSessionFork: false, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "Invented record key W-6" }],
              beforeTurn: ({ threadId }) => readCarryHook(threadId, sessions).pipe(Effect.asVoid),
            }),
          ),
          provideDeterministicTestRuntime,
        );
      };
      return Effect.gen(function* () {
        // 13,000 conversation tokens are worth compacting; 3,000 are carried even when cold.
        for (const [context, compactions, sent] of [
          [46_000, 1, "fresh"],
          [36_000, 0, "carried"],
        ] as const) {
          const base = yield* road(false, context);
          assert.include(base, { compactions });
          assert.strictEqual(base.later.sent, sent);
          // The same state plus an earlier copy's rows: with the switch off, nothing X added reads them.
          assert.deepStrictEqual(yield* road(true, context), base);
        }
      });
    },
  );

  it.effect(
    "a copy that never sent its request does not hold off compaction of the clean parent",
    () =>
      Effect.gen(function* () {
        const f = outsideFixture();
        let ctx: AvalonSessionContext["Service"];
        let reject = false;
        const offers: string[] = [];
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          f.use(sql);
          ctx = yield* AvalonSessionContext;
          yield* wake("first");
          yield* wake("work");
          const [first, work] = yield* carryRows;
          yield* sql`UPDATE avalon_wakeups SET cache_measurement = '{"read":30000,"written":3000}'
        WHERE wakeup_id = ${first!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('false'))
        WHERE kind = 'turn'`;
          yield* sql`INSERT INTO avalon_cache_parts SELECT 'review-part', org_id, 'owner', agent_id,
        model, last_request_at, last_request_at FROM avalon_wakeups WHERE wakeup_id = ${work!.wakeupId}`;
          yield* sql`UPDATE avalon_wakeups SET context_tokens = 46000, cache_part = 'review-part'
        WHERE wakeup_id = ${work!.wakeupId}`;
          reject = true;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside-one"));
          yield* Fiber.await(yield* run());
          reject = false;
          const outside = (yield* carryRows).at(-1)!;
          assert.isTrue(outside.threadId.startsWith(forkPrefix));
          assert.include(outside, { status: "failed", sent: "fork", lastRequestAt: null });
          assert.lengthOf(offers, 2);
          yield* TestClock.adjust("51 minutes");
          let requests = 0;
          const input = {
            now: Clock.currentTimeMillis,
            settings: (yield* ServerSettings.ServerSettingsService).getSettings,
            roster: () => "a".repeat(64),
            request: (
              ...[_candidate, _prior, due]: Parameters<
                Parameters<typeof SessionCompaction.check>[0]["request"]
              >
            ) =>
              Effect.gen(function* () {
                assert.isTrue(yield* due);
                requests++;
                return { status: "completed", summary: "Clean work notes.", usage: null } as const;
              }),
          };
          yield* SessionCompaction.check(input);
          assert.strictEqual(requests, 1);
        }).pipe(
          Effect.provide(
            carryHarness({
              prepare: f.prepare,
              settings: { avalonSessionFork: true, avalonSessionUpkeep: true },
              toolOutputs: [{ tool: "memory_search", output: "invented work" }],
              prepareContent: (input) =>
                reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
              beforeTurn: ({ threadId, message }) =>
                readCarryHook(threadId, ctx).pipe(
                  Effect.tap(() => Effect.sync(() => offers.push(message?.text ?? ""))),
                  Effect.asVoid,
                ),
            }),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect.each(["a miss, then a failed miss", "two failed misses"] as const)(
    "a copy that sent its request and then failed still counts its miss (%s)",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead = 0;
      let failing = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.await(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const failedMiss = Effect.fn("test.failedMiss")(function* (id: string) {
          failing = true;
          const row = yield* outside(id);
          failing = false;
          // Its request went out and read nothing of the parent: a miss, then the turn failed.
          assert.include(row, { sent: "fork", status: "failed" });
          assert.isNotNull(row.lastRequestAt);
          return row;
        });
        if (scenario === "a miss, then a failed miss") {
          assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
          assert.include(yield* failedMiss("failed-miss"), { missed: 1 });
        } else {
          yield* failedMiss("failed-miss-one");
          yield* failedMiss("failed-miss-two");
        }
        firstRead = 1000;
        const next = yield* outside("probe");
        // Every copy here sent a request that missed: copying pauses, as after two misses.
        assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
              get failed() {
                return failing;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    "a miss, then an unmeasured failed copy",
    "two unmeasured failed copies",
  ] as const)(
    "a sent copy with no measured read that then failed counts as a miss (%s)",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead: number | undefined = 0;
      let failing = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.await(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        const unmeasured = Effect.fn("test.unmeasured")(function* (id: string) {
          failing = true;
          firstRead = undefined;
          const row = yield* outside(id);
          failing = false;
          firstRead = 0;
          assert.include(row, { sent: "fork", status: "failed" });
          assert.isNotNull(row.lastRequestAt);
          return row;
        });
        if (scenario === "a miss, then an unmeasured failed copy")
          assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
        else assert.include(yield* unmeasured("unmeasured-zero"), { missed: 1 });
        // Sent and never measured, then failed: it may have written the whole history, so it is
        // a miss, never a hit.
        assert.include(yield* unmeasured("unmeasured-one"), { missed: 1 });
        firstRead = 1000;
        const next = yield* outside("probe");
        // Two misses in a row: copying pauses.
        assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
              get failed() {
                return failing;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a copy that sent nothing does not break the fork miss streak", () => {
    const fixture = outsideFixture();
    let context: AvalonSessionContext["Service"];
    let firstRead = 0;
    let reject = false;
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      context = yield* AvalonSessionContext;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      const outside = Effect.fn("test.outside")(function* (id: string) {
        yield* queue.enqueue(forkEvent(id));
        yield* Fiber.await(yield* run());
        return (yield* carryRows).at(-1)!;
      });
      assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
      reject = true;
      // Failed before dispatch: a copy row with no request, neither a hit nor a miss.
      assert.include(yield* outside("never-sent"), {
        sent: "fork",
        status: "failed",
        lastRequestAt: null,
      });
      reject = false;
      assert.include(yield* outside("miss-two"), { sent: "fork", missed: 1 });
      firstRead = 1000;
      const next = yield* outside("probe");
      // Two recorded misses and no hit between them: paused, the wake takes today's road.
      assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
    }).pipe(
      Effect.provide(
        harnessWith(
          {
            prepare: fixture.prepare,
            settings: { avalonSessionCarry: true, avalonSessionFork: true },
            prepareContent: (input) =>
              reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
            beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
          },
          Layer.merge(
            carryServices(),
            Layer.effect(
              AvalonCacheSessions,
              AvalonCacheSessions.pipe(
                Effect.map((cache) => ({
                  ...cache,
                  recordTurn: ({ threadId }) =>
                    Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                })),
              ),
            ).pipe(Layer.provide(AvalonCacheSessions.layer)),
          ),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    ["was answered", "answered"],
    ["was refused before any frame", "refused"],
    ["failed before sending", "unsent"],
  ] as const)(
    "a copy that %s moves its parent's keep-warm clock as today's wake would, or not at all",
    ([, outcome]) => {
      const fixture = outsideFixture();
      let reject = false;
      let refused = false;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const at = clean!.lastRequestAt!;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000, cache_part = 'parent-part'
          WHERE wakeup_id = ${clean!.wakeupId}`;
        yield* sql`INSERT INTO avalon_cache_parts VALUES ('parent-part', ${orgId}, 'owner', ${agentId},
          ${selection.model}, ${at}, ${at})`;
        yield* TestClock.adjust("10 minutes");
        reject = outcome === "unsent";
        refused = outcome === "refused";
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.await(yield* run());
        reject = false;
        refused = false;
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork" });
        assert.strictEqual(copy.lastRequestAt === null, outcome === "unsent");
        // Today the same wake runs on the parent and is recorded on its part once answered; a copy
        // sends the same opening, so an answered one does too. Any other moves nothing.
        const read = outcome === "answered";
        assert.deepStrictEqual(
          yield* sql`SELECT cache_part, json_extract(carry_json, '$.forkRead') AS "forkRead"
            FROM avalon_wakeups WHERE wakeup_id = ${copy.wakeupId}`,
          [{ cache_part: read ? "parent-part" : null, forkRead: read ? 900 : null }],
        );
        const moved = read ? copy.lastRequestAt : at;
        assert.deepStrictEqual(
          yield* sql`SELECT last_turn_at, last_request_at FROM avalon_cache_parts`,
          [{ last_turn_at: moved, last_request_at: moved }],
        );
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              prepareContent: (input) =>
                reject ? Effect.die("fixture failed before dispatch") : Effect.succeed(input),
              get failed() {
                return refused;
              },
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    // The provider measures a copy's first read only when a frame came back.
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) && !refused ? 900 : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "with the host's own defaults, an outside wake runs on a copy of the clean chat",
    () => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        // Copying is on by default: live captures showed every copy reading its parent's cache.
        const copy = (yield* carryRows).at(-1)!;
        assert.include(copy, { sent: "fork", carriedFrom: clean!.threadId });
        assert.isTrue(copy.threadId.startsWith(forkPrefix));
      }).pipe(
        Effect.provide(
          harnessWith(
            { prepare: fixture.prepare, settings: { avalonSessionCarry: true } },
            carryServices(),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([false, true])(
    "a same-chat compaction summary survives an outside wake (fork %s)",
    (enabled) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("clean-with-summary");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_session_seen SET summary = 'Invented safe same-chat summary', summary_at = 1`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
          forkEvent("outside-after-summary"),
        );
        yield* Fiber.join(yield* run());
        const turn = (yield* carryRows).at(-1)!;
        // A chat holding a summary takes today's road either way: the summary goes once.
        assert.include(turn, { sent: "fresh", reason: "summary", threadId: clean!.threadId });
        assert.include(carriedSend(yield* carryProjection).text, "Invented safe same-chat summary");
      }).pipe(
        Effect.provide(
          carryHarness({ prepare: fixture.prepare, settings: { avalonSessionFork: enabled } }),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("an unlaunched inherited-mark wake forks", () => {
    const fixture = outsideFixture();
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      const parent = yield* carryProjection;
      const queue = yield* AvalonEventQueue.AvalonEventQueue;
      yield* queue.enqueue({
        ...event("inherited-task"),
        _tag: "task.finished",
        threadId: clean!.threadId,
        messageId: MessageId.make("notice-not-dispatched"),
        taskIds: [NodeId.make("dispatch-task")],
        chatId: AvalonChatId.make("direct"),
        askedIn: [clean!.wakeupId],
      });
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from) VALUES
        (${orgId}, 'inherited-task', 'github')`;
      yield* Fiber.join(yield* run());
      const last = (yield* carryRows).at(-1)!;
      assert.include(last, { sent: "fork", outsideAtBuild: 1, carriedFrom: clean!.threadId });
      assert.isTrue(last.threadId.startsWith(forkPrefix));
      const threads = yield* ThreadManagement.ThreadManagementService;
      // The parent's own first run may get its checkpoint from T3's effect worker meanwhile.
      const runs = (projection: typeof parent) =>
        projection.runs.map(({ checkpointId: _checkpointId, ...run }) => run);
      assert.deepEqual(runs(yield* threads.getThreadProjection(clean!.threadId)), runs(parent));
    }).pipe(
      Effect.provide(carryHarness({ prepare: fixture.prepare })),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each([
    ["outside", "github", "fork"],
    ["company", undefined, "carried"],
  ] as const)(
    "the answer to an %s ask wakes its home chat on the matching session",
    ([, stamp, sent]) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('direct-lead', ${orgId}, 'direct', 'agent', ${agentId}, 'member', '2026-11-26')`;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const cleanKey = { orgId, agentId, threadId: clean!.threadId };
        const cleanSeen = yield* (yield* AvalonSessionContext).previous(cleanKey);
        yield* sql`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id, asker_chat_id, person_id,
          recipient, chat_id, widget_id, request_key, about_json, question, due_at, expires_at,
          asked_at, agent_name, person_name, chat_name, buttons_json, protected, ending, ended_at)
          VALUES (${orgId}, 'ASK-1', 1, ${agentId}, 'direct', 'owner', 'person', 'direct',
            'ask-card', 'ask-key', '[]', 'Invented question?', 1, 2, 0, 'Lead', 'Rhea', 'Rhea',
            '[]', 0, 'answered', 0)`;
        // As `AvalonAsks.outbox` publishes it: the ask's stamp rides on the answer event.
        const eventId = `${orgId}:ask:ASK-1:answered`;
        if (stamp !== undefined)
          yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
            VALUES (${orgId}, ${eventId}, ${stamp})`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue({
          ...event(eventId),
          _tag: "deferral.due",
          dedupeKey: "ask:ASK-1:answered",
          chatId: AvalonChatId.make("direct"),
          subject: { type: "ask", askId: AvalonAskId.make("ASK-1"), ending: "answered" },
          lateByMs: 0,
        });
        yield* Fiber.join(yield* run());
        const answer = (yield* carryRows).at(-1)!;
        assert.strictEqual(answer.status, "completed");
        assert.include(answer, { sent, outsideAtBuild: stamp === undefined ? 0 : 1 });
        assert.strictEqual(answer.threadId.startsWith(forkPrefix), stamp !== undefined);
        if (stamp === undefined) {
          assert.strictEqual(answer.threadId, clean!.threadId);
          return;
        }
        assert.include(answer, { carriedFrom: clean!.threadId });
        assert.deepEqual(yield* (yield* AvalonSessionContext).previous(cleanKey), cleanSeen);
        yield* wake("after-answer");
        const after = (yield* carryRows).at(-1)!;
        assert.include(after, { sent: "carried", threadId: clean!.threadId });
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect(
    "a fork of a compacted clean session is sent the full prompt its refill would get",
    () => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        yield* wake("compacted");
        const [clean] = yield* carryRows;
        assert.strictEqual(clean?.compacted, 1);
        yield* harborviewChanged();
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        const fork = (yield* carryRows).at(-1)!;
        assert.isTrue(fork.threadId.startsWith(forkPrefix));
        assert.include(fork, { sent: "fork", carriedFrom: clean!.threadId });
        const { text } = carriedSend(yield* carryProjection);
        assert.match(text!, /^Wake up\n\n/);
        assert.include(text, "Harborview Cold Storage");
        assert.notInclude(text, "This turn continues your session");
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare, compactsOn: 1 })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    ["carries the owner's next message, its own stamp clean", false],
    ["starts it fresh under the host's old rule", true],
  ] as const)("after a wake marked only mid-turn, the next one %s", ([, oldRule]) => {
    const fixture = outsideFixture();
    let mark = Effect.void;
    let context: AvalonSessionContext["Service"];
    return Effect.gen(function* () {
      context = yield* AvalonSessionContext;
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      mark = Effect.gen(function* () {
        const [live] = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_wakeups WHERE status = 'running'`;
        yield* markOutside({ orgId, wakeupId: live!.wakeupId }, "file");
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie);
      yield* wake("mid-turn");
      mark = Effect.void;
      const [, read] = yield* carryRows;
      assert.include(read, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 0 });
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: read!.wakeupId }));
      yield* wake("after-mid-turn");
      const after = (yield* carryRows).at(-1)!;
      if (oldRule) {
        assert.include(after, {
          sent: "fresh",
          reason: "marked",
          threadId: clean!.threadId,
          markSource: "earlier_outside_mid_turn",
        });
        return;
      }
      assert.include(after, {
        sent: "carried",
        reason: null,
        threadId: clean!.threadId,
        markSource: null,
        outsideAtBuild: 0,
      });
      const turn = { orgId, agentId, wakeupId: after.wakeupId };
      assert.isUndefined(yield* outsideStamp(turn));
      // Cloning a repo, refused after outside text, stays free on the turn that read none.
      assert.isTrue(yield* outsideToolAllowed(turn, "t3_project_clone", {}));
      assert.isFalse(
        yield* outsideToolAllowed({ ...turn, wakeupId: read!.wakeupId }, "t3_project_clone", {}),
      );
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare: fixture.prepare,
          onTurn: () => mark,
          beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
          settings: { avalonSessionOutsideEndsCarry: oldRule },
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect.each(["mixed", "co-owner", "room", "confined"] as const)(
    "an outside wake on the %s road never forks",
    (lane) => {
      const fixture = outsideFixture();
      return Effect.gen(function* () {
        const sql = yield* seedCarryRoom;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        if (lane === "confined") {
          yield* sql`INSERT INTO avalon_bill_reads (org_id, sha256, attachment_id, chat_id, message_id,
            name, file_type, mime_type, size_bytes, batch_id, position, agent_id, card_chat_id,
            widget_id, added_by_person_id, added_at, state, event_id, reads)
          VALUES (${orgId}, ${"a".repeat(64)}, ${`${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`},
            'direct', 'bills:fixture', 'IMG_0001.png', 'image', 'image/png', 68, 'fixture', 0, ${agentId},
            'direct', 'bills:fixture', 'owner', 0, 'reading', 'outside', 1)`;
          yield* queue.enqueue({
            ...event("outside"),
            _tag: "bills.read",
            chatId: AvalonChatId.make("direct"),
            batchId: "fixture",
            bills: ["a".repeat(64)],
          });
        } else {
          if (lane === "co-owner")
            yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'zoya'`;
          const ask = yield* ownerSays("outside", lane === "mixed" ? "direct" : "room");
          if (ask._tag !== "chat.message") throw new Error("Expected a chat event");
          yield* queue.enqueue(
            lane === "mixed"
              ? { ...ask, origin: { agentId, chatId: AvalonChatId.make("room") } }
              : ask,
          );
        }
        yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from) VALUES (${orgId}, 'outside', 'github')`;
        yield* Fiber.join(yield* run());
        const last = (yield* carryRows).at(-1)!;
        assert.include(last, { outsideAtBuild: 1, sent: "fresh" });
        assert.isFalse(last.threadId.startsWith(forkPrefix));
        if (lane === "confined") assert.isTrue(last.threadId.startsWith(BILLS_THREAD_PREFIX));
        assert.notEqual(last.threadId, clean!.threadId);
        assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
      }).pipe(
        Effect.provide(carryHarness({ prepare: fixture.prepare })),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each([
    [499, 1],
    [500, 0],
  ] as const)(
    "a fork's first request reading %d of 1,000 parent tokens has missed=%d",
    ([firstRead, missed]) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        fixture.use(sql);
        context = yield* AvalonSessionContext;
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
        yield* Fiber.join(yield* run());
        assert.include((yield* carryRows).at(-1), { sent: "fork", missed });
        yield* wake("clean-next");
        assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect.each(["two misses", "hit between misses", "24 hours later", "another agent"] as const)(
    "limits the fork miss streak: %s",
    (scenario) => {
      const fixture = outsideFixture();
      let context: AvalonSessionContext["Service"];
      let firstRead = 0;
      return Effect.gen(function* () {
        const sql = yield* seedCarry;
        context = yield* AvalonSessionContext;
        fixture.use(sql);
        yield* wake("clean");
        const [clean] = yield* carryRows;
        yield* sql`UPDATE avalon_wakeups SET context_tokens = 1000 WHERE wakeup_id = ${clean!.wakeupId}`;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const outside = Effect.fn("test.outside")(function* (id: string) {
          yield* queue.enqueue(forkEvent(id));
          yield* Fiber.join(yield* run());
          return (yield* carryRows).at(-1)!;
        });
        assert.include(yield* outside("miss-one"), { sent: "fork", missed: 1 });
        if (scenario === "hit between misses") {
          firstRead = 1000;
          assert.include(yield* outside("hit"), { sent: "fork", missed: 0 });
          firstRead = 0;
        }
        if (scenario !== "another agent")
          assert.include(yield* outside("miss-two"), { sent: "fork", missed: 1 });
        if (scenario === "another agent") {
          // History belongs to an agent, not to the shared host or company.
          yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
            VALUES ('another-agent', ${orgId}, 'Another lead', 'lead', 'owner', '2026-11-26')`;
          yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
            SELECT 'another-agent', org_id, 'Another lead', 0, models_json, '[]', owner_chat_id
            FROM avalon_leads WHERE agent_id = ${agentId}`;
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids, carry_json)
            SELECT 'another-' || n || '-' || wakeup_id, org_id, 'another-agent', model, started_at, status, '[]', carry_json
            FROM avalon_wakeups CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2)
            WHERE org_id = ${orgId} AND agent_id = ${agentId} AND json_extract(carry_json, '$.sent') = 'fork'`;
        }
        const shouldPause = scenario === "two misses";
        if (scenario === "24 hours later") {
          yield* TestClock.adjust("24 hours");
          // Only the streak's clock is under test: the clean session reads warm again, as if
          // read a minute ago, so a cold parent's fresh start doesn't stand in for the pause.
          const at = yield* Clock.currentTimeMillis;
          yield* sql`UPDATE avalon_wakeups SET last_request_at = ${at - 60_000},
            last_request_avalon_at = ${at - 60_000} WHERE wakeup_id = ${clean!.wakeupId}`;
        }
        firstRead = 1000;
        const next = yield* outside("probe");
        if (shouldPause) {
          // Paused, the wake carries on the chat's own session, and so does the next turn.
          assert.include(next, { sent: "carried", threadId: clean!.threadId, outsideAtBuild: 1 });
          yield* wake("clean-next");
          const after = (yield* carryRows).at(-1)!;
          assert.include(after, { sent: "carried", reason: null, threadId: clean!.threadId });
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: after.wakeupId }));
          return;
        }
        assert.include(next, { sent: "fork", missed: 0 });
        assert.isTrue(next.threadId.startsWith(forkPrefix));
        if (scenario === "24 hours later") {
          firstRead = 0;
          assert.include(yield* outside("after-probe"), { sent: "fork", missed: 1 });
        }
        yield* wake("clean-next");
        assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
      }).pipe(
        Effect.provide(
          harnessWith(
            {
              prepare: fixture.prepare,
              settings: { avalonSessionCarry: true, avalonSessionFork: true },
              beforeTurn: ({ threadId }) => readCarryHook(threadId, context).pipe(Effect.asVoid),
            },
            Layer.merge(
              carryServices(),
              Layer.effect(
                AvalonCacheSessions,
                AvalonCacheSessions.pipe(
                  Effect.map((cache) => ({
                    ...cache,
                    recordTurn: ({ threadId }) =>
                      Effect.succeed(threadId.startsWith(forkPrefix) ? firstRead : undefined),
                  })),
                ),
              ).pipe(Layer.provide(AvalonCacheSessions.layer)),
            ),
          ),
        ),
        provideDeterministicTestRuntime,
      );
    },
  );

  it.effect("a fork preparation defect sends the whole wake on a fresh disposable thread", () => {
    const fixture = outsideFixture();
    let broken = false;
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      const [clean] = yield* carryRows;
      const parent = yield* sql`SELECT * FROM avalon_session_seen`;
      broken = true;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
      yield* Fiber.await(yield* run());
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, {
        sent: "fresh",
        reason: "fork_prepare",
        throwaway: 1,
        status: "completed",
      });
      assert.isTrue(next.threadId.startsWith(forkPrefix));
      assert.strictEqual(carriedSend(yield* carryProjection).text, "Wake up");
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_session_seen`, parent);
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
      broken = false;
      yield* wake("clean-next");
      assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
    }).pipe(
      Effect.provide(
        carryHarness(
          { prepare: fixture.prepare },
          undefined,
          undefined,
          Layer.succeed(AvalonSessionFileProbe, {
            present: () =>
              broken ? Effect.die("fixture fork preparation broke") : Effect.succeed(true),
          }),
        ),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "an owner's message and reaction steer into the fork, and only posted lines reach the clean note",
    () =>
      Effect.gen(function* () {
        const fixture = outsideFixture();
        const hold = yield* Deferred.make<void>();
        const steers = yield* Queue.unbounded<{ runId: string; messageId: string }>();
        let holdFork = false;
        let context: AvalonSessionContext["Service"];
        let cleanNote = "";
        const posted = "Dispatch is confirmed for four.";
        const ownerText = "Please confirm dispatch at four.";
        const sentinel = "SENTINEL-JUNIPER-7731";
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          context = yield* AvalonSessionContext;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const chat = yield* ChatService.AvalonChatService;
          const owner = { _tag: "person", orgId, personId: AvalonPersonId.make("owner") } as const;
          const chatId = AvalonChatId.make("direct");
          yield* sql`UPDATE avalon_chats SET direct_key = 'owner:lead' WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
          VALUES ('direct-owner', ${orgId}, ${chatId}, 'person', 'owner', NULL, 'owner', '2026-11-26'),
            ('direct-lead', ${orgId}, ${chatId}, 'agent', NULL, ${agentId}, 'member', '2026-11-26')`;
          const say = (body: string, clientMessageId: string) =>
            chat.send(owner, { chatId, body, clientMessageId });
          yield* queue.enqueue(
            wakeEvent(yield* say("Check the dispatch schedule.", "clean"), agentId, undefined),
          );
          yield* Fiber.join(yield* run());
          const [clean] = yield* carryRows;
          const [reply] = yield* sql<{
            id: AvalonMessageId;
          }>`SELECT message_id AS id FROM avalon_messages
          WHERE org_id = ${orgId} AND source_wakeup_id = ${clean!.wakeupId} AND author_kind = 'agent'`;
          assert.isDefined(reply);
          holdFork = true;
          const threads = yield* ThreadManagement.ThreadManagementService;
          const running = yield* threads.streamDomainEvents.pipe(
            Stream.filter(
              (update) =>
                update.type === "provider-turn.updated" && update.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* queue.enqueue(forkEvent("outside"));
          const active = yield* run();
          yield* Fiber.join(running);
          const fork = (yield* carryRows).at(-1)!;
          assert.include(fork, { status: "running", sent: "fork" });
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* queue.enqueue(wakeEvent(yield* say(ownerText, "during"), agentId, undefined));
              yield* queue.enqueue({
                ...event("during-reaction"),
                _tag: "chat.reaction",
                chatId,
                messageId: reply!.id,
                emoji: "👍",
                provenance: {
                  _tag: "human",
                  personId: owner.personId,
                  memberId: AvalonMemberId.make("direct-owner"),
                },
              });
            }),
          );
          const steer = yield* Queue.take(steers);
          const forkRequest = carriedSend(yield* carryProjection);
          assert.strictEqual(steer.runId, forkRequest.run.id);
          assert.include(forkRequest.text, sentinel);
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(active);
          assert.deepStrictEqual(
            yield* sql`SELECT tag, state FROM avalon_events
          WHERE wakeup_id = ${fork.wakeupId} ORDER BY tag`,
            [
              { tag: "chat.message", state: "done" },
              { tag: "chat.reaction", state: "done" },
              { tag: "github", state: "done" },
            ],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT body FROM avalon_messages
          WHERE source_wakeup_id = ${fork.wakeupId} AND author_kind = 'agent'`,
            [{ body: posted }],
          );
          holdFork = false;
          yield* queue.enqueue(
            wakeEvent(yield* say("Anything else?", "after"), agentId, undefined),
          );
          yield* Fiber.join(yield* run());
          assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: clean!.threadId });
          assert.include(cleanNote, ownerText);
          assert.include(cleanNote, posted);
          assert.notInclude(cleanNote, sentinel);
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                settings: {
                  avalonSessionCarry: true,
                  avalonSessionFork: true,
                  avalonBackgroundModelSelection: null,
                  avalonTriggerSendOnly: false,
                },
                prepare: fixture.prepare,
                recentChat: true,
                replyText: posted,
                turnText: (input) => input.events.find((item) => item._tag === "github")?.summary,
                toolOutputs: (threadId) =>
                  threadId.startsWith(forkPrefix)
                    ? [{ tool: "avalon_github_diff", output: sentinel }]
                    : [],
                holdRunning: () => (holdFork ? hold : undefined),
                providerSteers: steers,
                beforeTurn: ({ threadId }) =>
                  Effect.gen(function* () {
                    const note = yield* readCarryHook(threadId, context);
                    if (!threadId.startsWith(forkPrefix)) cleanNote = note;
                  }),
              },
              Layer.merge(carryServices(), ReplyBridge.layer.pipe(Layer.provideMerge(chatLayers))),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("a fork has the outside-content tool refusal before its first call", () => {
    const fixture = outsideFixture();
    let sql: SqlClient.SqlClient;
    let refusal: string | undefined;
    let denied: ReadonlyArray<string> = [];
    const refusedTools = Object.entries(OUTSIDE_TOOLS).flatMap(([name, policy]) =>
      policy === "refused" ? [name] : [],
    );
    return Effect.gen(function* () {
      sql = yield* seedCarry;
      fixture.use(sql);
      yield* wake("clean");
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(forkEvent("outside"));
      yield* Fiber.join(yield* run());
      assert.include((yield* carryRows).at(-1), { sent: "fork", status: "completed" });
      assert.strictEqual(refusal, SESSION_REFUSAL.outside);
      assert.deepStrictEqual(denied, refusedTools);
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare: fixture.prepare,
          beforeTurn: ({ threadId }) =>
            Effect.gen(function* () {
              if (!threadId.startsWith(forkPrefix)) return;
              const [turn] = yield* sql<{
                wakeupId: AvalonWakeupId;
              }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
            WHERE org_id = ${orgId} AND thread_id = ${threadId} AND status = 'running'`;
              refusal = yield* fullSessionRefusal(threadId);
              denied = yield* Effect.filter(refusedTools, (name) =>
                outsideToolAllowed({ orgId, agentId, wakeupId: turn!.wakeupId }, name, {}).pipe(
                  Effect.map((allowed) => !allowed),
                ),
              );
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.orDie),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect(
    "restart interrupts an in-flight fork and requeues it without adopting or changing its parent",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const rebound = yield* Deferred.make<void>();
        let leaveRunning = false;
        const fixture = outsideFixture();
        yield* Effect.gen(function* () {
          const sql = yield* seedCarry;
          fixture.use(sql);
          yield* wake("clean");
          const [clean] = yield* carryRows;
          yield* recordUse(
            {
              orgId,
              agentId,
              seat: "owner",
              model: selection.model,
              fingerprint: "clean-part",
            },
            { wakeupId: clean!.wakeupId, startedAt: 0, lastRequestAt: 0 },
          );
          const untouched = Effect.all([
            sql`SELECT carry_json, context_tokens, cache_part FROM avalon_wakeups WHERE wakeup_id = ${clean!.wakeupId}`,
            sql`SELECT * FROM avalon_session_seen WHERE thread_id = ${clean!.threadId}`,
            sql`SELECT * FROM avalon_cache_parts WHERE fingerprint = 'clean-part'`,
          ]);
          const parent = yield* untouched;
          const queue = yield* AvalonEventQueue.AvalonEventQueue;
          const identity = yield* AvalonIdentity.AvalonIdentity;
          const fork = ThreadId.make(`${forkPrefix}left-running`);
          const wakeupId = AvalonWakeupId.make("left-running");
          yield* queue.enqueue(forkEvent("outside"));
          yield* TestClock.adjust("20 seconds");
          yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: selection.model }));
          yield* markOutside({ orgId, wakeupId }, "github");
          yield* identity.registerAgentThread({
            orgId,
            agentId,
            threadId: fork,
            chatId: AvalonChatId.make("direct"),
          });
          leaveRunning = true;
          const sent = yield* (yield* ThreadLaunch.ThreadLaunchService).launch({
            commandId: CommandId.make("avalon-fork-in-flight"),
            threadId: fork,
            title: "Dispatch",
            projectId: ProjectId.make(`${STORED_ID.prefix}org`),
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            createdBy: "system",
            creationSource: "server",
            initialMessage: {
              messageId: MessageId.make(AvalonIdentity.wakeupMessageId(wakeupId)),
              text: "Only the turn",
              attachments: [],
            },
          });
          yield* Deferred.await(started);
          yield* sql`UPDATE avalon_wakeups SET thread_id = ${fork}, run_id = ${sent.projection.runs[0]!.id},
          carry_json = '{"sent":"fork","outsideAtBuild":true}' WHERE wakeup_id = ${wakeupId}`;
          const registry = yield* AvalonLeadRegistry.AvalonLeadRegistry;
          const restart = WakeupRunner.WakeupRunner.pipe(
            Effect.flatMap((runner) => runner.recover),
            Effect.provide(
              Layer.fresh(WakeupRunner.layer).pipe(Layer.provideMerge(carryServices("restarted"))),
            ),
            Effect.provideService(AvalonLeadRegistry.AvalonLeadRegistry, {
              ...registry,
              register: (id, caller) =>
                registry
                  .register(id, caller)
                  .pipe(Effect.tap(() => Deferred.succeed(rebound, undefined))),
            }),
          );
          const result = yield* Effect.raceFirst(
            restart.pipe(Effect.as("requeued")),
            Deferred.await(rebound).pipe(Effect.as("adopted")),
          );
          assert.strictEqual(result, "requeued");
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_wakeups WHERE wakeup_id = ${wakeupId}`,
            [{ status: "failed" }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT state, attempts FROM avalon_events WHERE event_id = 'outside'`,
            [{ state: "queued", attempts: 1 }],
          );
          assert.deepStrictEqual(
            yield* sql`SELECT ended_at IS NOT NULL AS ended FROM avalon_agent_threads WHERE thread_id = ${fork}`,
            [{ ended: 1 }],
          );
          assert.deepStrictEqual(yield* untouched, parent);
          assert.isFalse(yield* outsideRead({ orgId, wakeupId: clean!.wakeupId }));
          const [retry] = yield* sql<{
            not_before: number;
          }>`SELECT not_before FROM avalon_events WHERE event_id = 'outside'`;
          yield* TestClock.adjust(retry!.not_before - (yield* Clock.currentTimeMillis));
          leaveRunning = false;
          yield* Fiber.join(yield* run());
          const retried = (yield* carryRows).at(-1)!;
          assert.notStrictEqual(retried.threadId, fork);
          assert.strictEqual(retried.status, "completed");
          const [wakeAfter, seenAfter, partAfter] = yield* untouched;
          assert.deepStrictEqual([wakeAfter, seenAfter], [parent[0], parent[1]]);
          // The retried copy was answered, so keep-warm times the parent's part from it.
          assert.deepStrictEqual(partAfter, [
            {
              ...parent[2][0],
              last_request_at: retried.lastRequestAt,
              last_turn_at: retried.lastRequestAt,
            },
          ]);
        }).pipe(
          Effect.provide(
            harnessWith(
              {
                prepare: fixture.prepare,
                settings: { avalonSessionCarry: true, avalonSessionFork: true },
                untilInterrupted: () => leaveRunning,
                onTurn: () =>
                  leaveRunning
                    ? Deferred.succeed(started, undefined).pipe(Effect.asVoid)
                    : Effect.void,
              },
              Layer.merge(
                carryServices(),
                Layer.effect(
                  AvalonCacheSessions,
                  AvalonCacheSessions.pipe(
                    Effect.map((cache) => ({
                      ...cache,
                      // The retried copy is answered, so its first read is measured.
                      recordTurn: ({ threadId }) =>
                        Effect.succeed(threadId.startsWith(forkPrefix) ? 900 : undefined),
                    })),
                  ),
                ).pipe(Layer.provide(AvalonCacheSessions.layer)),
              ),
            ),
          ),
        );
      }).pipe(provideDeterministicTestRuntime),
  );

  it.effect("with avalonSessionFork off, outside wakes run as today", () => {
    let database: SqlClient.SqlClient | undefined;
    const prepare: Memory.Memory["Service"]["prepareWakeup"] = (org, wakeupId) =>
      Effect.gen(function* () {
        if (database !== undefined && wakeupId !== undefined) {
          const [github] = yield* database`SELECT 1 FROM avalon_events
            WHERE org_id = ${org} AND wakeup_id = ${wakeupId} AND tag = 'github'`;
          // The real prompt marks a GitHub wake without a trusted trigger.
          if (github !== undefined)
            yield* inheritOutside({
              orgId: org,
              wakeupId,
              eventIds: [],
              shows: "github",
            }).pipe(Effect.provideService(SqlClient.SqlClient, database));
        }
        return { head: "abc", indexAsOf: DateTime.makeUnsafe(0), read: "/private/tmp" };
      }).pipe(Effect.orDie);
    return Effect.gen(function* () {
      const sql = yield* seedCarry;
      database = sql;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
      yield* wake("dispatch-direct");
      yield* wake("dispatch-group", "private");
      const [direct, group] = yield* carryRows;
      yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue({
        ...event("dispatch-github"),
        _tag: "github",
        deliveryId: "dispatch-delivery",
        dedupeKey: "dispatch-delivery",
        eventName: "push",
        repo: "invented/dispatch",
        summary: "Invented external change",
      });
      yield* Fiber.join(yield* run());
      const github = (yield* carryRows).at(-1)!;
      assert.include(github, { sent: "carried", threadId: direct!.threadId, outsideAtBuild: 1 });
      assert.isTrue(yield* outsideRead({ orgId, wakeupId: github.wakeupId }));
      yield* wake("dispatch-group-next", "private");
      assert.include((yield* carryRows).at(-1), { sent: "carried", threadId: group!.threadId });
      // The GitHub text stays in the direct chat's session; its next turn starts unstamped.
      yield* wake("dispatch-direct-next");
      const next = (yield* carryRows).at(-1)!;
      assert.include(next, { sent: "carried", reason: null, threadId: direct!.threadId });
      assert.isFalse(yield* outsideRead({ orgId, wakeupId: next.wakeupId }));
    }).pipe(
      Effect.provide(
        carryHarness({
          prepare,
          settings: { avalonSessionFork: false },
          beforeTurn: ({ threadId }) => readCarryHook(threadId).pipe(Effect.asVoid),
        }),
      ),
      provideDeterministicTestRuntime,
    );
  });

  it.effect("a task an owner's mixed wake delegated is answered in the run T3 started", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const sql = yield* seedCarry;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
            VALUES ('private', ${orgId}, 'team_group', 'Dispatch', 0, '2026-11-26')`;
        const mixed = yield* ownerSays("dispatch-mixed", "private");
        if (mixed._tag !== "chat.message") throw new Error("Expected a chat event");
        yield* queue.enqueue({
          ...mixed,
          origin: { agentId, chatId: AvalonChatId.make("direct") },
        });
        yield* Fiber.join(yield* run());
        const asked = yield* carryProjection;
        const task = yield* taskNotice(asked.thread.id, asked.runs[0]!, "dispatch");
        const { run: notice, message } = yield* task.dispatch;
        yield* (yield* TaskWake.make).enqueue(message);
        yield* (yield* ThreadManagement.ThreadManagementService)
          .streamStoredEventsFrom({
            threadId: asked.thread.id,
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
        const answering = yield* run();
        yield* Deferred.succeed(held, undefined);
        yield* Fiber.join(answering);
        const last = (yield* carryRows).at(-1)!;
        const [answer] = yield* sql<{ runId: string | null }>`SELECT run_id AS "runId"
            FROM avalon_wakeups WHERE wakeup_id = ${last.wakeupId}`;
        // One run answers the finished task: the wake takes over T3's, never starts its own beside it.
        assert.strictEqual(answer?.runId, notice.id);
        // Still a mixed wake: no chat continues it or stores it as a session.
        assert.include(last, { threadId: asked.thread.id, reason: "other_chat" });
        assert.deepStrictEqual(yield* sql`SELECT thread_id FROM avalon_session_seen`, []);
      }).pipe(
        Effect.provide(
          carryHarness({ holdRunning: (ordinal) => (ordinal === 2 ? held : undefined) }),
        ),
      );
    }).pipe(provideDeterministicTestRuntime),
  );

  it.effect(
    "teammates carry only their own chat; a co-owner seat with file tools starts fresh",
    () =>
      Effect.gen(function* () {
        const sql = yield* seedCarry;
        const send = Effect.fn("test.teammateSays")(function* (
          id: string,
          person: string,
          chatId: string,
        ) {
          const member = `${chatId}-${person}`;
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${id}, ${orgId}, ${chatId},
            (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_messages WHERE chat_id = ${chatId}),
            'human', ${person}, ${member}, 'member', 'text', 'Invented question', '[]', 'posted', '2026-11-26')`;
          yield* (yield* AvalonEventQueue.AvalonEventQueue).enqueue(
            laneMessage(id, chatId, person, member),
          );
          yield* Fiber.join(yield* run());
        });
        yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
        VALUES (${orgId}, 'arjun', 'arjun', 'Arjun', 'member', '2026-11-26')`;
        for (const person of ["zoya", "arjun", "meera"]) {
          const chatId = `direct-${person}`;
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, shared_at, shared_from_seq,
          last_seq, created_at) VALUES (${chatId}, ${orgId}, 'direct', ${`${person}:lead`}, 1, 0, 0, '2026-11-26')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
          role, joined_at) VALUES (${`${chatId}-${person}`}, ${orgId}, ${chatId}, 'person', ${person}, 'member', '2026-11-26')`;
        }
        yield* send("zoya-first", "zoya", "direct-zoya");
        yield* send("arjun-first", "arjun", "direct-arjun");
        yield* send("zoya-second", "zoya", "direct-zoya");
        yield* send("arjun-second", "arjun", "direct-arjun");
        yield* send("meera-first", "meera", "direct-meera");
        yield* send("meera-second", "meera", "direct-meera");
        const [z1, a1, z2, a2, m1, m2] = yield* carryRows;
        assert.notEqual(z1?.threadId, a1?.threadId);
        assert.include(z2, { sent: "carried", threadId: z1!.threadId });
        assert.include(a2, { sent: "carried", threadId: a1!.threadId });
        assert.include(m1, { sent: "fresh", reason: "thread" });
        assert.include(m2, { sent: "fresh", reason: "thread" });
        const saved = yield* sql`SELECT chat_id FROM avalon_session_seen ORDER BY chat_id`;
        assert.deepStrictEqual(saved, [{ chat_id: "direct-arjun" }, { chat_id: "direct-zoya" }]);
      }).pipe(Effect.provide(carryHarness()), provideDeterministicTestRuntime),
  );
});
