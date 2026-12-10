import { isOrchestrationV2WorkActive, type OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { reconnect } from "../followDomainEvents.ts";
import type { KinStop } from "./KinStop.ts";

/**
 * While paused, a run's or linked task's end, or a run a stop holds, re-reads what runs; a run that
 * starts is stopped too. Starts after the last stored event, so nothing ends unseen while it
 * subscribes; a reconnect starts from the newest event and re-reads every paused company once.
 */
export const watchPausedRuns = Effect.fn("KinStop.watchPausedRuns")(function* (
  stop: KinStop["Service"],
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const latest = sql<{ sequence: number | null }>`
    SELECT MAX(sequence) AS sequence FROM orchestration_events`.pipe(
    Effect.map(([row]) => row?.sequence ?? 0),
    Effect.orDie,
  );
  const start = yield* latest;
  const follow = (
    eventType: "run.updated" | "subagent.updated",
    on: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>,
  ) => {
    let after: number | undefined;
    return Effect.gen(function* () {
      if (after === undefined) after = start;
      else {
        // Read before the check, so an end after it still arrives on the stream.
        after = yield* latest;
        yield* stop.recheck();
      }
      yield* threads
        .streamStoredEventsFrom({ afterSequence: after, eventType })
        .pipe(Stream.runForEach(({ event }) => on(event)));
    }).pipe(Effect.sandbox, reconnect("pause watch"), Effect.forever, Effect.forkScoped);
  };
  yield* follow("run.updated", (event) => {
    if (event.type !== "run.updated") return Effect.void;
    const { status, queueHeld } = event.payload;
    if (ThreadManagement.isTerminalRunStatus(status) || (status === "queued" && queueHeld === true))
      return stop.runEnded(event.threadId);
    // A stop never moves a run into these; only a new run or a released hold does.
    return (status === "queued" && queueHeld !== true) ||
      status === "preparing" ||
      status === "starting"
      ? stop.runStarted(event.threadId)
      : Effect.void;
  });
  yield* follow("subagent.updated", (event) =>
    event.type === "subagent.updated" &&
    event.payload.remoteChild !== undefined &&
    !isOrchestrationV2WorkActive(event.payload.status)
      ? stop.runEnded(event.threadId)
      : Effect.void,
  );
});
