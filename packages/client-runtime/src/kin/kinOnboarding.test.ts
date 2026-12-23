import { describe, expect, it } from "@effect/vitest";

import {
  kinChiefChatted,
  kinHasActiveConnection,
  kinOnboardingDismissKey,
  kinOwnerSetupChecklist,
  kinTeammateWelcomeActions,
} from "./kinOnboarding.ts";

describe("kinOnboarding", () => {
  it("keeps the owner's set-up list to what only they can do, done when all of it is", () => {
    const partial = kinOwnerSetupChecklist({
      chiefChatted: true,
      teammateInvited: false,
      connectionAdded: false,
    });
    expect(partial.steps.map((step) => [step.action, step.done])).toEqual([
      ["open:chief", true],
      ["settings:team", false],
      ["settings:connections", false],
    ]);
    expect([partial.completed, partial.total, partial.allDone]).toEqual([1, 3, false]);
    const all = { chiefChatted: true, teammateInvited: true, connectionAdded: true };
    expect(kinOwnerSetupChecklist(all).allDone).toBe(true);
  });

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
      kinChiefChatted(chats, {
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

  it("counts a connection only while it works, whichever of the three kinds it is", () => {
    const view = (
      connections: ReadonlyArray<"active" | "needs_sign_in" | "needs_review" | "error">,
      mailboxes?: ReadonlyArray<"active" | "needs_sign_in">,
    ) => ({
      connections: connections.map((state) => ({ state })),
      ...(mailboxes === undefined ? {} : { mailboxes: mailboxes.map((state) => ({ state })) }),
    });
    const account = { login: "rhea", orgs: [], scopes: [], problem: null };
    expect(kinHasActiveConnection(null, null)).toBe(false);
    expect(kinHasActiveConnection(view([]), { account: null })).toBe(false);
    expect(
      kinHasActiveConnection(view(["needs_sign_in", "needs_review", "error"], ["needs_sign_in"]), {
        account: null,
      }),
    ).toBe(false);
    expect(kinHasActiveConnection(view(["error", "active"]), null)).toBe(true);
    expect(kinHasActiveConnection(view([], ["needs_sign_in", "active"]), null)).toBe(true);
    expect(kinHasActiveConnection(null, { account })).toBe(true);
    expect(kinHasActiveConnection(view(["error"]), { account })).toBe(true);
    expect(
      kinHasActiveConnection(null, { account: { ...account, problem: "sign-in expired" } }),
    ).toBe(false);
  });

  it("hides the Chief tile when a teammate can't reach it", () => {
    expect(kinTeammateWelcomeActions({}).map((a) => a.id)).toEqual(["chief", "notifications"]);
    expect(kinTeammateWelcomeActions({ hasChief: false }).map((a) => a.id)).toEqual([
      "notifications",
    ]);
  });

  it("scopes dismissal key to environment, org, and person", () => {
    expect(kinOnboardingDismissKey("env-1", "org-1", "p-1")).toBe("env-1:org-1:p-1");
  });
});
