import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { reconnect } from "../followDomainEvents.ts";
import type { KinStop } from "./KinStop.ts";

/**
 * While a company is paused, each run that ends makes it read what still runs again, so a pause
 * whose last stuck run ends says so on every screen without a retry or a poll.
 */
export const watchPausedRuns = Effect.fn("KinStop.watchPausedRuns")(function* (
  stop: KinStop["Service"],
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  yield* threads.streamDomainEvents.pipe(
    Stream.runForEach((event) =>
      event.type === "run.updated" && ThreadManagement.isTerminalRunStatus(event.payload.status)
        ? stop.runEnded(event.threadId)
        : Effect.void,
    ),
    Effect.sandbox,
    reconnect("pause watch"),
    Effect.forever,
    Effect.forkScoped,
  );
});
