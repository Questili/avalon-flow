import { describe, expect, it } from "vite-plus/test";

import { kinToastPosition } from "./kinToastPosition";

describe("where a toast sits", () => {
  it("is off the top of every Avalon Flow page, where its toolbars are", () => {
    expect(kinToastPosition("/kin", false)).toBe("bottom-center");
    expect(kinToastPosition("/kin/env/org/files", false)).toBe("bottom-center");
    expect(kinToastPosition("/kindred", false)).toBe("top-right");
    expect(kinToastPosition("/settings", false)).toBe("top-right");
  });

  it("stays off a chat's composer, at the top right", () => {
    expect(kinToastPosition("/kin/env/org/chat-1", true)).toBe("top-right");
  });
});
