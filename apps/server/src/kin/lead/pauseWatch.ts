import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { reconnect } from "../followDomainEvents.ts";
import type { KinStop } from "./KinStop.ts";

/**
 * While paused, a run's end, a queued run a stop holds, or a linked task's end re-reads what runs.
 * Starts after the last event stored before it returns, so a run the restart catch-up stops can't
 * end unseen while the stream subscribes; a reconnect resumes from the last event it read.
 */
export const watchPausedRuns = Effect.fn("KinStop.watchPausedRuns")(function* (
  stop: KinStop["Service"],
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  // Any event written later has a higher sequence; replaying a few older ones only reads again.
  const [latest] = yield* sql<{
    sequence: number | null;
  }>`SELECT MAX(sequence) AS sequence FROM orchestration_events`.pipe(Effect.orDie);
  let after = latest?.sequence ?? 0;
  yield* Stream.suspend(() => threads.streamStoredEventsFrom({ afterSequence: after })).pipe(
    Stream.runForEach(({ sequence, event }) => {
      after = sequence;
      return (event.type === "run.updated" &&
        (ThreadManagement.isTerminalRunStatus(event.payload.status) ||
          (event.payload.status === "queued" && event.payload.queueHeld === true))) ||
        (event.type === "subagent.updated" &&
          event.payload.remoteChild !== undefined &&
          !isOrchestrationV2WorkActive(event.payload.status))
        ? stop.runEnded(event.threadId)
        : Effect.void;
    }),
    Effect.sandbox,
    reconnect("pause watch"),
    Effect.forever,
    Effect.forkScoped,
  );
});
