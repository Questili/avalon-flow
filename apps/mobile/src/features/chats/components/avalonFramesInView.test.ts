import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  AVALON_FRAMES_APART_MS,
  AVALON_FRAMES_LEAVE_MS,
  AVALON_FRAMES_SETTLE_MS,
  avalonFramesInView,
} from "./avalonFramesInView";

const at = (sizeVisible: number, size = 400) => ({ scrollSize: 800, size, sizeVisible });

// LegendList's tokens for one row: on screen, then a single leaving token, then nothing.
describe("a page's frames as LegendList reports its row", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    // The turn-taking is shared by every row, so the last one's rest runs out here.
    vi.runAllTimers();
    vi.useRealTimers();
  });

  const frames = (settles = false) => {
    const states: Array<boolean> = [];
    return { states, ...avalonFramesInView((inView) => states.push(inView), settles) };
  };

  it("loads on screen and unloads a moment after the one leaving token", () => {
    const row = frames();
    row.onToken(at(120));
    expect(row.states).toEqual([true]);
    row.onToken(at(-20));
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS - 1);
    expect(row.states).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(row.states).toEqual([true, false]);
  });

  it("keeps the WebView when a fling brings the row back before then", () => {
    const row = frames();
    row.onToken(at(400));
    row.onToken(at(-20));
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS / 2);
    row.onToken(at(60));
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS * 2);
    expect(row.states).toEqual([true]);
  });

  it("ignores an unplaced row and an unmeasured list", () => {
    const row = frames();
    row.onToken(at(400));
    row.onToken(at(-1, 0));
    row.onToken({ scrollSize: 0, size: 400, sizeVisible: -400 });
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS * 2);
    expect(row.states).toEqual([true]);
  });

  it("on Android loads nothing a scroll passes, and rows that stay one after another", () => {
    const passed = Array.from({ length: 30 }, () => frames(true));
    for (const row of passed) {
      row.onToken(at(400));
      vi.advanceTimersByTime(AVALON_FRAMES_SETTLE_MS / 2);
      row.onToken(at(-20));
    }
    const [first, second] = [frames(true), frames(true)];
    first.onToken(at(400));
    second.onToken(at(200));
    second.onToken(at(220));
    vi.advanceTimersByTime(AVALON_FRAMES_SETTLE_MS);
    expect([first.states, second.states]).toEqual([[true], []]);
    vi.advanceTimersByTime(AVALON_FRAMES_APART_MS);
    expect([first.states, second.states]).toEqual([[true], [true]]);
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS);
    expect(passed.flatMap((row) => row.states)).not.toContain(true);
  });

  it("on Android a row that comes back with its frames takes no other row's turn", () => {
    const [back, next] = [frames(true), frames(true)];
    back.onToken(at(400));
    vi.advanceTimersByTime(AVALON_FRAMES_SETTLE_MS + AVALON_FRAMES_APART_MS);
    back.onToken(at(-20));
    back.onToken(at(60));
    next.onToken(at(400));
    vi.advanceTimersByTime(AVALON_FRAMES_SETTLE_MS);
    expect([back.states, next.states]).toEqual([[true], [true]]);
  });

  it("drops a pending unload when the row goes away", () => {
    const row = frames();
    row.onToken(at(400));
    row.onToken(at(-20));
    row.dispose();
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS * 2);
    expect(row.states).toEqual([true]);
  });
});
