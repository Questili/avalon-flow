import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";

import { answeringRestartContinuation } from "../orchestration-v2/RestartBackgroundNote.ts";

/** A restart or usage-limit recovery carries the previous run's pending work. */
export const continuationOf = (run: OrchestrationV2Run | undefined) =>
  run?.restartContinuationOfRunId ?? run?.usageLimitContinuationOfRunId;

/** T3's `answeringRestartContinuation`, which also follows usage-limit recoveries. */
export function answeringContinuation(
  runs: ReadonlyArray<OrchestrationV2Run>,
  run: OrchestrationV2Run,
): OrchestrationV2Run {
  let current = answeringRestartContinuation(runs, run);
  for (let hops = 0; hops < runs.length; hops++) {
    const next = runs.find((candidate) => candidate.usageLimitContinuationOfRunId === current.id);
    if (next === undefined) break;
    current = answeringRestartContinuation(runs, next);
  }
  return current;
}
