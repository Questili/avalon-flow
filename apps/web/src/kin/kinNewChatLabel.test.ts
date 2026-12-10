import { describe, expect, it } from "vite-plus/test";

import { kinNewChatLabel } from "./kinNewChatLabel";

describe("the + button's words", () => {
  it("promise only what this person's menu holds", () => {
    expect(kinNewChatLabel({ group: false, agent: false, teammate: false })).toBe("New chat");
    expect(kinNewChatLabel({ group: true, agent: false, teammate: false })).toBe(
      "New chat or group",
    );
    expect(kinNewChatLabel({ group: true, agent: true, teammate: false })).toBe(
      "New chat or group",
    );
    expect(kinNewChatLabel({ group: true, agent: true, teammate: true })).toBe(
      "New chat, group, agent or teammate",
    );
  });
});
