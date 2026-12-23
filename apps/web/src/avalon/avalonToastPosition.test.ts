import { describe, expect, it } from "vite-plus/test";

import { avalonToastPosition } from "./avalonToastPosition";

describe("where a toast sits", () => {
  it("is off the top of every Avalon Flow page, where its toolbars are", () => {
    expect(avalonToastPosition("/avalon", false)).toBe("bottom-center");
    expect(avalonToastPosition("/avalon/env/org/files", false)).toBe("bottom-center");
    expect(avalonToastPosition("/kindred", false)).toBe("top-right");
    expect(avalonToastPosition("/settings", false)).toBe("top-right");
  });

  it("stays off a chat's composer, at the top right", () => {
    expect(avalonToastPosition("/avalon/env/org/chat-1", true)).toBe("top-right");
  });
});
