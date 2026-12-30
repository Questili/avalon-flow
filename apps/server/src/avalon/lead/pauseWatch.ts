import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { reconnect } from "../followDomainEvents.ts";
import type { AvalonStop } from "./AvalonStop.ts";

/**
 * While paused, a run's end, a queued run a stop holds, or a linked task's end re-reads what runs.
 * Starts after the last event stored before it returns, so a run the restart catch-up stops can't
 * end unseen while the stream subscribes. A reconnect starts from the newest event and reads every
 * paused company once instead of replaying what it missed.
 */
export const watchPausedRuns = Effect.fn("AvalonStop.watchPausedRuns")(function* (
  stop: AvalonStop["Service"],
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
    wakes: (event: OrchestrationV2DomainEvent) => boolean,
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
        .pipe(
          Stream.runForEach(({ event }) =>
            wakes(event) ? stop.runEnded(event.threadId) : Effect.void,
          ),
        );
    }).pipe(Effect.sandbox, reconnect("pause watch"), Effect.forever, Effect.forkScoped);
  };
  yield* follow(
    "run.updated",
    (event) =>
      event.type === "run.updated" &&
      (ThreadManagement.isTerminalRunStatus(event.payload.status) ||
        (event.payload.status === "queued" && event.payload.queueHeld === true)),
  );
  yield* follow(
    "subagent.updated",
    (event) =>
      event.type === "subagent.updated" &&
      event.payload.remoteChild !== undefined &&
      !isOrchestrationV2WorkActive(event.payload.status),
  );
});
