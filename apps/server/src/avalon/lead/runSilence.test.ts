import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ForceStopThreadError } from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { MAX_SILENCE_MS, RUN_SILENCE_MS, waitAsking } from "./runSilence.ts";

const input = {
  projectId: ProjectId.make("proj-1"),
  threadId: ThreadId.make("thread-1"),
  runId: RunId.make("run-1"),
};

const makeThreads = (
  options: {
    readonly activeRunId?: () => RunId;
    readonly forceStop?: (args: {
      readonly threadId: ThreadId;
      readonly runId?: RunId;
    }) => "settled" | "superseded" | "still_running";
    readonly completeAtMs?: number;
    readonly settleInterruptedAtMs?: number;
  } = {},
) => {
  let settled = false;
  const activeRun = () => options.activeRunId?.() ?? input.runId;
  return {
    waitForThread: ({ timeoutMs }: { readonly timeoutMs: number }) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (settled) {
          return { timedOut: false, run: { id: activeRun(), status: "interrupted" } };
        }
        if (
          options.settleInterruptedAtMs !== undefined &&
          now + timeoutMs >= options.settleInterruptedAtMs
        ) {
          yield* Effect.sleep(Math.max(0, options.settleInterruptedAtMs - now));
          settled = true;
          return { timedOut: false, run: { id: activeRun(), status: "interrupted" } };
        }
        if (options.completeAtMs !== undefined && now + timeoutMs >= options.completeAtMs) {
          yield* Effect.sleep(Math.max(0, options.completeAtMs - now));
          return { timedOut: false, run: { id: activeRun(), status: "completed" } };
        }
        yield* Effect.sleep(timeoutMs);
        return {
          timedOut: !settled,
          run: { id: activeRun(), status: settled ? "interrupted" : "running" },
        };
      }),
    forceStopThread: (args: { readonly threadId: ThreadId; readonly runId?: RunId }) =>
      Effect.gen(function* () {
        const outcome = options.forceStop ? options.forceStop(args) : "settled";
        if (outcome === "superseded") {
          return yield* new OrchestrationV2ForceStopThreadError({
            threadId: args.threadId,
            reason: "superseded",
          });
        }
        if (outcome === "settled") {
          settled = true;
          return { killed: true, settled: true };
        }
        return yield* new OrchestrationV2ForceStopThreadError({ threadId: args.threadId });
      }),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"];
};

describe("waitAsking", () => {
  it.effect(
    "stops a silent run at MAX_SILENCE_MS after both quiet asks instead of looping forever",
    () =>
      Effect.gen(function* () {
        const asks: Array<{ ask: 1 | 2; at: number }> = [];
        const stopped: Array<{ threadId: ThreadId; runId?: RunId }> = [];
        const threads = makeThreads({
          forceStop: (args) => {
            stopped.push(args);
            return "settled";
          },
        });
        const fiber = yield* waitAsking(
          threads,
          input,
          () => 0,
          () => Effect.void,
          (ask) => Clock.currentTimeMillis.pipe(Effect.map((at) => void asks.push({ ask, at }))),
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("15 minutes");
        assert.deepStrictEqual(asks, [{ ask: 1, at: 900_000 }]);
        assert.isEmpty(stopped);

        yield* TestClock.adjust("45 minutes");
        assert.deepStrictEqual(asks, [
          { ask: 1, at: 900_000 },
          { ask: 2, at: 3_600_000 },
        ]);
        assert.isEmpty(stopped);

        yield* TestClock.adjust("59 minutes");
        assert.isUndefined(fiber.pollUnsafe());
        assert.isEmpty(stopped);

        yield* TestClock.adjust("1 minute");
        const result = yield* Fiber.join(fiber);
        assert.isTrue(result.timedOut);
        assert.strictEqual(result.run?.status, "failed");
        assert.strictEqual(yield* Clock.currentTimeMillis, MAX_SILENCE_MS);
        assert.deepStrictEqual(stopped, [{ threadId: input.threadId, runId: input.runId }]);
      }),
  );

  it.effect("stops the active continuation run when waitForThread follows a superseded run", () =>
    Effect.gen(function* () {
      const continuationRunId = RunId.make("run-2");
      const stopped: Array<RunId | undefined> = [];
      const threads = makeThreads({
        activeRunId: () => continuationRunId,
        forceStop: (args) => {
          stopped.push(args.runId);
          return args.runId === continuationRunId ? "settled" : "superseded";
        },
      });
      const fiber = yield* waitAsking(
        threads,
        input,
        () => 0,
        () => Effect.void,
        () => Effect.void,
        0,
        RUN_SILENCE_MS,
      ).pipe(Effect.forkChild);

      yield* TestClock.adjust("15 minutes");
      const result = yield* Fiber.join(fiber);
      assert.isTrue(result.timedOut);
      assert.strictEqual(result.run?.id, continuationRunId);
      assert.strictEqual(result.run?.status, "failed");
      assert.deepStrictEqual(stopped, [continuationRunId]);
    }),
  );

  it.effect(
    "holds ownership and retries teardown until settlement is verified when stopping fails",
    () =>
      Effect.gen(function* () {
        let attempts = 0;
        let windows = 0;
        const threads = makeThreads({
          forceStop: () => {
            attempts += 1;
            return attempts >= 2 ? "settled" : "still_running";
          },
        });
        const fiber = yield* waitAsking(
          threads,
          input,
          () => 0,
          () => Effect.sync(() => void (windows += 1)),
          () => Effect.void,
          0,
          RUN_SILENCE_MS,
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("15 minutes");
        // First stop attempt failed and the run is still active: waitAsking must NOT return yet.
        assert.strictEqual(attempts, 1);
        assert.isUndefined(fiber.pollUnsafe());

        // After the retry interval, waitAsking renews its window, retries stop, and settles.
        yield* TestClock.adjust("1 minute");
        const result = yield* Fiber.join(fiber);
        assert.isTrue(result.timedOut);
        assert.strictEqual(result.run?.status, "failed");
        assert.strictEqual(attempts, 2);
        assert.isAtLeast(windows, 2);
      }),
  );

  it.effect(
    "normalizes a late teardown that settles as interrupted during the retry window to timedOut + failed",
    () =>
      Effect.gen(function* () {
        const threads = makeThreads({
          forceStop: () => "still_running",
          settleInterruptedAtMs: RUN_SILENCE_MS + 30_000,
        });
        const fiber = yield* waitAsking(
          threads,
          input,
          () => 0,
          () => Effect.void,
          () => Effect.void,
          0,
          RUN_SILENCE_MS,
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("15 minutes");
        assert.isUndefined(fiber.pollUnsafe());

        // Teardown settles mid-retry-window as "interrupted": waitAsking must still report timedOut + failed.
        yield* TestClock.adjust("30 seconds");
        const result = yield* Fiber.join(fiber);
        assert.isTrue(result.timedOut);
        assert.strictEqual(result.run?.status, "failed");
      }),
  );

  it.effect("resets the hard silence deadline whenever provider activity arrives", () =>
    Effect.gen(function* () {
      let activity = 0;
      const stopped: Array<unknown> = [];
      const threads = makeThreads({
        forceStop: (args) => {
          stopped.push(args);
          return "settled";
        },
        completeAtMs: RUN_SILENCE_MS * 2 + 60_000,
      });
      const fiber = yield* waitAsking(
        threads,
        input,
        () => activity,
        () => Effect.void,
        () => Effect.void,
        0,
        RUN_SILENCE_MS * 2,
      ).pipe(Effect.forkChild);

      yield* TestClock.adjust("14 minutes");
      activity = yield* Clock.currentTimeMillis;
      yield* TestClock.adjust("17 minutes");
      const result = yield* Fiber.join(fiber);
      assert.isFalse(result.timedOut);
      assert.isEmpty(stopped);
    }),
  );
});
