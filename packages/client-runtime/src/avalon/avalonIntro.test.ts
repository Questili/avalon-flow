import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonIntroVisible, avalonStartDraft } from "./avalonIntro.ts";

const from = (author: AvalonMessage["author"]) => ({ author }) as AvalonMessage;
const lead = from({ _tag: "agent", agentId: "lead" } as never);
const mine = from({ _tag: "human", personId: "owner" } as never);
const someoneElse = from({ _tag: "human", personId: "guest" } as never);

const base = {
  ownsLead: true,
  agentName: "Tech lead",
  viewerPersonId: "owner",
  messages: [lead, someoneElse],
  pendingCount: 0,
  historyIncomplete: false,
};

describe("avalonIntroVisible", () => {
  it.each([
    ["shows until the owner has said anything", {}, true],
    ["hides once the owner's message is in the feed", { messages: [lead, mine] }, false],
    ["hides while the owner's first send is still in the outbox", { pendingCount: 1 }, false],
    ["hides while older messages could hold the owner's", { historyIncomplete: true }, false],
    ["shows only to the lead's owner", { ownsLead: false }, false],
    ["needs the lead's name to introduce it", { agentName: null }, false],
    ["needs to know who the viewer is", { viewerPersonId: null }, false],
    ["hides once the composer has an in-progress draft", { hasDraft: true }, false],
  ] as const)("%s", (_name, overrides, visible) => {
    expect(avalonIntroVisible({ ...base, ...overrides })).toBe(visible);
  });
});

describe("avalonStartDraft", () => {
  it("writes the starter when the draft is empty or whitespace", () => {
    expect(avalonStartDraft("Remind me tomorrow at 9 to ", "")).toBe("Remind me tomorrow at 9 to ");
    expect(avalonStartDraft("Remind me tomorrow at 9 to ", "   ")).toBe(
      "Remind me tomorrow at 9 to ",
    );
  });

  it("preserves existing draft text instead of overwriting it", () => {
    expect(avalonStartDraft("Remind me tomorrow at 9 to ", "Check the invoice")).toBe(
      "Check the invoice\n\nRemind me tomorrow at 9 to ",
    );
  });
});
