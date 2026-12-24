import { describe, expect, it } from "@effect/vitest";

import { avalonChiefChatted, avalonOnboardingDismissKey } from "./avalonOnboarding.ts";

describe("avalonOnboarding", () => {
  it("counts the walkthrough done from the viewer's own chat with the Chief, co-owners' included", () => {
    const person = (personId: string) => ({
      leftAt: null,
      principal: { _tag: "person", personId },
    });
    const agent = (agentId: string) => ({ leftAt: null, principal: { _tag: "agent", agentId } });
    const chat = (members: ReadonlyArray<object>, extra: object = {}) =>
      ({
        orgId: "org-1",
        kind: "direct",
        members,
        lastMessageAt: "2026-12-20T09:00:00.000Z",
        ...extra,
      }) as never;
    const chatted = (...chats: ReadonlyArray<never>) =>
      avalonChiefChatted(chats, {
        orgId: "org-1" as never,
        agentId: "chief" as never,
        me: new Set(["co-owner"]),
      });
    const mine = [person("co-owner"), agent("chief")];
    expect(chatted(chat(mine))).toBe(true);
    expect(chatted(chat(mine, { lastMessageAt: null }))).toBe(false);
    expect(chatted(chat(mine, { orgId: "org-2" }))).toBe(false);
    expect(chatted(chat(mine, { kind: "team_group" }))).toBe(false);
    expect(chatted(chat([person("co-owner"), agent("sales")]))).toBe(false);
    expect(chatted(chat([person("rhea"), agent("chief")]))).toBe(false);
  });

  it("scopes dismissal key to environment, org, and person", () => {
    expect(avalonOnboardingDismissKey("env-1", "org-1", "p-1")).toBe("env-1:org-1:p-1");
  });
});
