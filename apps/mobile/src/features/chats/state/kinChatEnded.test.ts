import type { KinChatScreenState } from "@t3tools/client-runtime/kin/kinChatFeed";
import { describe, expect, it } from "vite-plus/test";

import { kinChatFeedShown } from "./kinChatEnded";

const ready = { _tag: "ready" } as KinChatScreenState;

describe("kinChatFeedShown", () => {
  it("takes a loaded chat's messages and composer away once its company's session ends", () => {
    expect(kinChatFeedShown(ready, true)).toBe(false);
  });

  it("shows a loaded chat while the session lasts, and never a chat that isn't loaded", () => {
    expect(kinChatFeedShown(ready, false)).toBe(true);
    expect(kinChatFeedShown({ _tag: "offline" }, false)).toBe(false);
  });
});
