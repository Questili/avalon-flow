import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";

const MAX_DELAY_MS = 2_147_483_647;

const clampDelay = (ms: number) => Math.max(0, Math.min(MAX_DELAY_MS, Math.round(ms)));

export function afterBounded(ms: number, fn: () => void): () => void {
  return scheduleKinBounded({ delayMs: clampDelay(ms), maxRuns: 1 }, () => {
    fn();
  });
}

export function intervalBounded(ms: number, maxRuns: number, fn: () => boolean | void): () => void {
  return scheduleKinBounded({ delayMs: clampDelay(ms), maxRuns }, () => fn() !== false);
}

export function sleepBounded(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("Operation aborted"),
    );
  }
  return new Promise((resolve, reject) => {
    const cancel = afterBounded(ms, () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    const onAbort = () => {
      cancel();
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Operation aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
