import type { OrchestrationV2Run } from "@t3tools/contracts";

/** A restart or usage-limit recovery carries the previous run's pending work. */
export const continuationOf = (run: OrchestrationV2Run | undefined) =>
  run?.restartContinuationOfRunId ?? run?.usageLimitContinuationOfRunId;

export function latestContinuation(
  runs: ReadonlyArray<OrchestrationV2Run>,
  run: OrchestrationV2Run,
): OrchestrationV2Run {
  let current = run;
  for (let hops = 0; hops < runs.length; hops++) {
    const next = runs.find(
      (candidate) =>
        candidate.restartContinuationOfRunId === current.id ||
        candidate.usageLimitContinuationOfRunId === current.id,
    );
    if (next === undefined) break;
    current = next;
  }
  return current;
}
