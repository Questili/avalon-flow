import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  CommandId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";

/** Times a silence observation window, not a chat run. */
export const RUN_SILENCE_MS = 900_000;
/** Hard silence ceiling so a stalled provider turn never holds chat locks or background slots forever. */
export const MAX_SILENCE_MS = 2 * 3_600_000;

const PROVIDER_EVENTS: ReadonlySet<OrchestrationV2DomainEvent["type"]> = new Set([
  "turn-item.updated",
  "message.updated",
  "provider-turn.updated",
  "provider-thread.updated",
  "runtime-request.updated",
  "subagent.updated",
  "node.updated",
  "plan.updated",
]);

/**
 * When the provider last showed it was working, if `event` is its doing: text, a tool call or
 * result, a status or a request. A person's or Avalon's own message into the thread is not.
 */
export const activityAt = (event: OrchestrationV2DomainEvent) =>
  !PROVIDER_EVENTS.has(event.type) ||
  (event.type === "turn-item.updated" && event.payload.type === "user_message") ||
  (event.type === "message.updated" && event.payload.role === "user")
    ? undefined
    : DateTime.toEpochMillis(event.occurredAt);

/**
 * Waits for the run to end for as long as it keeps showing activity. It reports `timedOut` only
 * once `RUN_SILENCE_MS` has passed since `lastActivity()`. `eachWindow` runs as each window of
 * waiting starts, so what the run holds while it may run lasts that window too.
 */
export const waitWhileActive = Effect.fn("AvalonRunSilence.waitWhileActive")(function* <E, R>(
  threads: ThreadManagementService.ThreadManagementService["Service"],
  input: { readonly projectId: ProjectId; readonly threadId: ThreadId; readonly runId: RunId },
  lastActivity: () => number,
  eachWindow: Effect.Effect<void, E, R>,
) {
  while (true) {
    yield* eachWindow;
    const result = yield* threads.waitForThread({
      ...input,
      timeoutMs: Math.max(0, lastActivity() + RUN_SILENCE_MS - (yield* Clock.currentTimeMillis)),
    });
    if (!result.timedOut || (yield* Clock.currentTimeMillis) >= lastActivity() + RUN_SILENCE_MS)
      return result;
  }
});

const QUIET_ASKS_MS = [900_000, 3_600_000] as const;
const STOP_SETTLE_TIMEOUT_MS = 10_000;
const STOP_RETRY_MS = 60_000;
const MAX_STOP_ATTEMPTS = 3;

const requestStopRun = (
  threads: ThreadManagementService.ThreadManagementService["Service"],
  input: { readonly projectId: ProjectId; readonly threadId: ThreadId; readonly runId: RunId },
) =>
  typeof threads.forceStopThread === "function"
    ? threads.forceStopThread({ threadId: input.threadId, runId: input.runId }).pipe(
        Effect.as(true),
        Effect.catchCause(() => Effect.succeed(false)),
      )
    : typeof threads.interruptThread === "function"
      ? threads
          .interruptThread({
            projectId: input.projectId,
            threadId: input.threadId,
            runId: input.runId,
            commandId: CommandId.make(`${STORED_ID.base}silence:${input.runId}`),
            reason: "Turn stayed silent past its limit.",
          })
          .pipe(
            Effect.as(true),
            Effect.catchCause(() => Effect.succeed(false)),
          )
      : Effect.succeed(false);

const stopAndVerifySettled = Effect.fn("AvalonRunSilence.stopAndVerifySettled")(function* (
  threads: ThreadManagementService.ThreadManagementService["Service"],
  input: { readonly projectId: ProjectId; readonly threadId: ThreadId; readonly runId: RunId },
  initialRunId: RunId,
) {
  let targetRunId = initialRunId;
  for (let attempt = 0; attempt < MAX_STOP_ATTEMPTS; attempt++) {
    const requested = yield* requestStopRun(threads, { ...input, runId: targetRunId });
    const settled = yield* threads.waitForThread({
      ...input,
      timeoutMs: requested ? STOP_SETTLE_TIMEOUT_MS : 0,
    });
    if (!settled.timedOut) return settled;
    const activeRunId = settled.run?.id;
    if (activeRunId !== undefined && activeRunId !== targetRunId) {
      targetRunId = activeRunId;
      continue;
    }
    if (!requested) return undefined;
  }
  return undefined;
});

type WaitResult = Effect.Success<
  ReturnType<ThreadManagementService.ThreadManagementService["Service"]["waitForThread"]>
>;

const normalizeStoppedSilence = (settled: WaitResult): WaitResult =>
  settled.run?.status === "completed"
    ? settled
    : {
        ...settled,
        timedOut: true,
        run: settled.run === null ? null : { ...settled.run, status: "failed" as const },
      };

export const waitAsking = Effect.fn("AvalonRunSilence.waitAsking")(function* <
  E,
  R,
  QuietError,
  QuietServices,
>(
  threads: ThreadManagementService.ThreadManagementService["Service"],
  input: { readonly projectId: ProjectId; readonly threadId: ThreadId; readonly runId: RunId },
  lastActivity: () => number,
  eachWindow: (quietSince: number | null) => Effect.Effect<void, E, R>,
  onQuiet: (ask: 1 | 2, since: number) => Effect.Effect<void, QuietError, QuietServices>,
  alreadyAsked = 0,
  maxSilenceMs: number | null = MAX_SILENCE_MS,
) {
  let asked = alreadyAsked;
  let stopping = false;
  while (true) {
    const threshold = QUIET_ASKS_MS[asked];
    const since = lastActivity();
    const quietAt = since + (threshold ?? QUIET_ASKS_MS[0]);
    const deadline = maxSilenceMs === null ? Infinity : since + maxSilenceMs;
    const nowBefore = yield* Clock.currentTimeMillis;
    const stillQuiet = threshold === undefined && nowBefore >= quietAt;
    yield* eachWindow(stillQuiet ? since : null);
    const wakeAt = Math.min(stillQuiet ? Infinity : quietAt, deadline);
    const timeoutMs = stopping
      ? Math.min(RUN_SILENCE_MS, STOP_RETRY_MS)
      : Math.max(0, Math.min(RUN_SILENCE_MS, wakeAt - (yield* Clock.currentTimeMillis)));
    const result = yield* threads.waitForThread({
      ...input,
      timeoutMs,
    });
    if (!result.timedOut) return stopping ? normalizeStoppedSilence(result) : result;
    const latest = lastActivity();
    const now = yield* Clock.currentTimeMillis;
    if (threshold !== undefined && now - latest >= threshold) {
      yield* onQuiet(asked === 0 ? 1 : 2, latest);
      asked++;
    }
    if (maxSilenceMs !== null && now - latest >= maxSilenceMs) {
      const settled = yield* stopAndVerifySettled(threads, input, result.run?.id ?? input.runId);
      if (settled !== undefined) return normalizeStoppedSilence(settled);
      stopping = true;
    } else {
      stopping = false;
    }
  }
});
