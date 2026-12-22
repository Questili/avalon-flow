import { describe, expect, it } from "vite-plus/test";

import { avalonNewChatLabel } from "./avalonNewChatLabel";

describe("the + button's words", () => {
  it("name everything this person's menu holds, and nothing more", () => {
    const label = (group: boolean, agent: boolean, teammate: boolean) =>
      avalonNewChatLabel({ group, agent, teammate });
    expect(label(false, false, false)).toBe("New chat");
    expect(label(true, false, false)).toBe("New chat or group");
    expect(label(false, true, false)).toBe("New chat or agent");
    expect(label(false, false, true)).toBe("New chat or teammate");
    expect(label(true, true, false)).toBe("New chat, group or agent");
    expect(label(true, false, true)).toBe("New chat, group or teammate");
    expect(label(false, true, true)).toBe("New chat, agent or teammate");
    expect(label(true, true, true)).toBe("New chat, group, agent or teammate");
  });
});
