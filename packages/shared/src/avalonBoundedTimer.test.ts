import { afterEach, expect, it, vi } from "vite-plus/test";

import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

afterEach(() => vi.useRealTimers());

it("stops a retry even if its callback always asks for one more run", () => {
  vi.useFakeTimers();
  const tick = vi.fn(() => true);
  scheduleAvalonBounded({ delayMs: 3_000, maxRuns: 2 }, tick);
  vi.runAllTimers();
  expect(tick).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels on cleanup, including cleanup during a run", () => {
  vi.useFakeTimers();
  const tick = vi.fn(() => {
    cancel();
    return true;
  });
  const cancel = scheduleAvalonBounded({ delayMs: 3_000, maxRuns: 2 }, tick);
  vi.runAllTimers();
  expect(tick).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("refuses non-finite limits before it starts a timer", () => {
  vi.useFakeTimers();
  expect(() => scheduleAvalonBounded({ delayMs: 1, maxRuns: Infinity }, () => true)).toThrow(
    "finite run limit",
  );
  expect(vi.getTimerCount()).toBe(0);
});
