// oxlint-disable effecttsgo/global-timers -- The bounded callback adapter runs in clients without an Effect runtime.

export function scheduleAvalonBounded(
  { delayMs, maxRuns }: { readonly delayMs: number; readonly maxRuns: number },
  tick: () => boolean | void,
): () => void {
  if (!Number.isSafeInteger(maxRuns) || maxRuns < 1) {
    throw new RangeError("A scheduled retry needs a positive, finite run limit.");
  }
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 2_147_483_647) {
    throw new RangeError("A scheduled retry needs a valid timer delay.");
  }
  let remaining = maxRuns;
  let timer: ReturnType<typeof setTimeout>;
  const run = () => {
    remaining--;
    if (tick() === true && remaining > 0) timer = setTimeout(run, delayMs);
  };
  timer = setTimeout(run, delayMs);
  return () => {
    remaining = 0;
    clearTimeout(timer);
  };
}
