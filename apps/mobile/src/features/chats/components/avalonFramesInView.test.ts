import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { AVALON_FRAMES_LEAVE_MS, avalonFramesInView } from "./avalonFramesInView";

const at = (sizeVisible: number, size = 400) => ({ scrollSize: 800, size, sizeVisible });

// LegendList's tokens for one row: on screen, then a single leaving token, then nothing.
describe("a page's frames as LegendList reports its row", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const frames = () => {
    const states: Array<boolean> = [];
    return { states, ...avalonFramesInView((inView) => states.push(inView)) };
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
    expect(row.states).toEqual([true, true]);
  });

  it("ignores an unplaced row and an unmeasured list", () => {
    const row = frames();
    row.onToken(at(400));
    row.onToken(at(-1, 0));
    row.onToken({ scrollSize: 0, size: 400, sizeVisible: -400 });
    vi.advanceTimersByTime(AVALON_FRAMES_LEAVE_MS * 2);
    expect(row.states).toEqual([true]);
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
