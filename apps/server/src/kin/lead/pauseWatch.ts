import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { reconnect } from "../followDomainEvents.ts";
import type { KinStop } from "./KinStop.ts";

/**
 * While a company is paused, each run that ends (or task in a linked environment) makes it read
 * what still runs again, so a pause whose last stuck run ends says so on every screen without a
 * retry or a poll.
 */
export const watchPausedRuns = Effect.fn("KinStop.watchPausedRuns")(function* (
  stop: KinStop["Service"],
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  yield* threads.streamDomainEvents.pipe(
    Stream.runForEach((event) =>
      (event.type === "run.updated" &&
        ThreadManagement.isTerminalRunStatus(event.payload.status)) ||
      (event.type === "subagent.updated" &&
        event.payload.remoteChild !== undefined &&
        !isOrchestrationV2WorkActive(event.payload.status))
        ? stop.runEnded(event.threadId)
        : Effect.void,
    ),
    Effect.sandbox,
    reconnect("pause watch"),
    Effect.forever,
    Effect.forkScoped,
  );
});
