import { describe, expect, it } from "vite-plus/test";

import { kinFramesStayMounted } from "./kinFramesInView";

const at = (sizeVisible: number, size = 400) => ({ scrollSize: 800, size, sizeVisible });

describe("a page's frames during a fling", () => {
  it("loads a screen ahead and unloads only two screens away", () => {
    expect(kinFramesStayMounted(false, at(120))).toBe(true);
    // Offscreen, sizeVisible is minus the distance: 500 points below is within a screen.
    expect(kinFramesStayMounted(false, at(-500))).toBe(true);
    expect(kinFramesStayMounted(false, at(-1200))).toBe(false);
    expect(kinFramesStayMounted(true, at(-1200))).toBe(true);
    expect(kinFramesStayMounted(true, at(-1700))).toBe(false);
  });

  it("keeps what it had while the row is unplaced or the list unmeasured", () => {
    expect(kinFramesStayMounted(true, at(-1, 0))).toBe(true);
    expect(kinFramesStayMounted(false, at(-1, 0))).toBe(false);
    expect(kinFramesStayMounted(true, { scrollSize: 0, size: 400, sizeVisible: -5000 })).toBe(true);
  });
});
