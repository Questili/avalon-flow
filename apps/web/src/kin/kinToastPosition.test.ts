import { describe, expect, it } from "vite-plus/test";

import { kinToastPosition } from "./kinToastPosition";

describe("where a toast sits", () => {
  it("is off the top of every Avalon Flow page, where its toolbars are", () => {
    expect(kinToastPosition("/kin")).toBe("bottom-center");
    expect(kinToastPosition("/kin/env/org/files")).toBe("bottom-center");
    expect(kinToastPosition("/kindred")).toBe("top-right");
    expect(kinToastPosition("/settings")).toBe("top-right");
  });
});
