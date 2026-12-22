import type { AvalonChatScreenState } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { describe, expect, it } from "vite-plus/test";

import { avalonChatFeedShown } from "./avalonChatEnded";

const ready = { _tag: "ready" } as AvalonChatScreenState;

describe("avalonChatFeedShown", () => {
  it("takes a loaded chat's messages and composer away once its company's session ends", () => {
    expect(avalonChatFeedShown(ready, true)).toBe(false);
  });

  it("shows a loaded chat while the session lasts, and never a chat that isn't loaded", () => {
    expect(avalonChatFeedShown(ready, false)).toBe(true);
    expect(avalonChatFeedShown({ _tag: "offline" }, false)).toBe(false);
  });
});
