import { mFallback } from "gt-i18n";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";

import { KIN_MILESTONE_BEAT_MS, KIN_MILESTONES, KIN_TASK_PULSE_MS } from "../kinMilestones.ts";
import {
  kinMilestoneBeatActive,
  kinMilestoneBeatFinish,
  kinMilestoneBeatInit,
  kinMilestoneBeatNext,
} from "./kinMilestoneBeat.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("kinMilestoneBeat", () => {
  it("does not beat on initial mount even when already reached", () => {
    const initial = kinMilestoneBeatInit(true, "DL-7");
    expect(kinMilestoneBeatActive(initial)).toBe(false);
    const same = kinMilestoneBeatNext(initial, true, "DL-7");
    expect(same).toBe(initial);
    expect(kinMilestoneBeatActive(same)).toBe(false);
  });

  it("fires on a live false -> true transition and clears via scheduleKinBounded with zero timers left", () => {
    vi.useFakeTimers();
    let state = kinMilestoneBeatInit(false, "DL-7");
    expect(kinMilestoneBeatActive(state)).toBe(false);

    state = kinMilestoneBeatNext(state, true, "DL-7");
    expect(kinMilestoneBeatActive(state)).toBe(true);
    const { beatId } = state;

    const cancel = scheduleKinBounded({ delayMs: KIN_MILESTONE_BEAT_MS, maxRuns: 1 }, () => {
      state = kinMilestoneBeatFinish(state, beatId);
    });
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(KIN_MILESTONE_BEAT_MS - 1);
    expect(kinMilestoneBeatActive(state)).toBe(true);

    vi.advanceTimersByTime(1);
    expect(kinMilestoneBeatActive(state)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    cancel();
  });

  it("cancels cleanly on unmount and leaves zero active timers", () => {
    vi.useFakeTimers();
    let state = kinMilestoneBeatNext(kinMilestoneBeatInit(false, "W-1"), true, "W-1");
    expect(kinMilestoneBeatActive(state)).toBe(true);
    const { beatId } = state;

    const cancel = scheduleKinBounded({ delayMs: KIN_TASK_PULSE_MS, maxRuns: 1 }, () => {
      state = kinMilestoneBeatFinish(state, beatId);
    });
    expect(vi.getTimerCount()).toBe(1);

    cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(KIN_TASK_PULSE_MS * 2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not beat when switching identity to an already-reached record", () => {
    const openDeal = kinMilestoneBeatInit(false, "DL-1");
    const switchedToWonDeal = kinMilestoneBeatNext(openDeal, true, "DL-2");
    expect(kinMilestoneBeatActive(switchedToWonDeal)).toBe(false);
  });

  it("cancels an active beat when reverted (undo/reopen) and re-fires on a new completion", () => {
    let state = kinMilestoneBeatInit(false, "DL-7");
    state = kinMilestoneBeatNext(state, true, "DL-7");
    expect(kinMilestoneBeatActive(state)).toBe(true);

    state = kinMilestoneBeatNext(state, false, "DL-7");
    expect(kinMilestoneBeatActive(state)).toBe(false);

    state = kinMilestoneBeatNext(state, true, "DL-7");
    expect(kinMilestoneBeatActive(state)).toBe(true);
    expect(state.beatId).toBe(2);
  });
});

describe("KIN_MILESTONES copy", () => {
  it("resolves warm localized milestone strings via mFallback", () => {
    expect(mFallback(KIN_MILESTONES.dealWonHeadline)).toBe("Deal won");
    expect(mFallback(KIN_MILESTONES.dealWonToast("Clinic pilot"))).toContain("Clinic pilot");
    expect(mFallback(KIN_MILESTONES.dealWonBecameClient("Brightwater"))).toContain("Brightwater");
    expect(mFallback(KIN_MILESTONES.goalReached)).toBe("Goal reached");
    expect(mFallback(KIN_MILESTONES.paidInFull)).toBe("Paid in full");
    expect(mFallback(KIN_MILESTONES.allClearTitle)).toBe("All caught up");
  });
});
