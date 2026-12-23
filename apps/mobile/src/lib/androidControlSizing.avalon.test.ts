import { describe, expect, it } from "vite-plus/test";

import { androidMenuWidth } from "./androidControlSizing";
import { deriveMenuHorizontalPlacement } from "./menu-placement";

describe("androidMenuWidth", () => {
  it("widens with system text up to the screen, so Ask Chief of staff keeps one line", () => {
    expect(androidMenuWidth(250, 1)).toBe(250);
    expect(androidMenuWidth(250, 0.85)).toBe(250);
    const placed = deriveMenuHorizontalPlacement({
      anchorX: 360,
      anchorWidth: 48,
      overlayWidth: 412,
      desiredWidth: androidMenuWidth(250, 2),
      margin: 12,
      hinge: null,
    });
    expect(placed).toEqual({ left: 12, width: 388 });
  });
});
