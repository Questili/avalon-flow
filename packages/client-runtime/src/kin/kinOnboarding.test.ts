import { describe, expect, it } from "@effect/vitest";
import { mSource } from "gt-i18n";

import {
  KIN_ONBOARDING_COPY,
  kinChiefChatted,
  kinHasActiveConnection,
  kinOnboardingDismissKey,
  kinOwnerSetupChecklist,
  kinTeammateWelcomeActions,
  type KinOwnerSetupSignals,
} from "./kinOnboarding.ts";

describe("kinOnboarding", () => {
  it("computes live owner checklist progress with the 90-second company walkthrough", () => {
    const partial = kinOwnerSetupChecklist({
      companyReady: true,
      aiSignedIn: true,
      chiefChatted: false,
      teammateInvited: false,
      connectionAdded: false,
    });
    expect(partial.completed).toBe(2);
    expect(partial.total).toBe(5);
    expect(partial.allDone).toBe(false);
    expect(partial.steps.map((s) => [s.id, s.done])).toEqual([
      ["company", true],
      ["ai-account", true],
      ["chief-chat", false],
      ["teammate", false],
      ["connection", false],
    ]);
    const walkthrough = partial.steps.find((s) => s.id === "chief-chat")!;
    expect(mSource(walkthrough.title)).toBe("90-second company walkthrough");
    expect(mSource(walkthrough.detail)).toBe(
      "Tell me about your company like you'd tell a new hire",
    );
    expect(walkthrough.resumable).toBe(true);

    const complete = kinOwnerSetupChecklist({
      companyReady: true,
      aiSignedIn: true,
      chiefChatted: true,
      teammateInvited: true,
      connectionAdded: true,
    });
    expect(complete.allDone).toBe(true);
    expect(complete.completed).toBe(5);
    expect(complete.steps.find((s) => s.id === "chief-chat")?.resumable).toBe(true);
  });

  it("offers creating Chief of staff instead of substituting another agent when Chief is missing", () => {
    const noChief = kinOwnerSetupChecklist({
      companyReady: true,
      aiSignedIn: true,
      chiefChatted: false,
      teammateInvited: false,
      connectionAdded: false,
      hasChief: false,
    });
    const walkthrough = noChief.steps.find((s) => s.id === "chief-chat")!;
    expect(mSource(walkthrough.actionLabel)).toBe("Create Chief of staff");
    expect(walkthrough.resumable).toBeUndefined();
  });

  it("omits AI account step when provider management is unavailable", () => {
    const checklist = kinOwnerSetupChecklist({
      companyReady: true,
      aiSignedIn: false,
      chiefChatted: false,
      teammateInvited: false,
      connectionAdded: false,
      canManageProviders: false,
    });
    expect(checklist.steps.map((s) => s.id)).toEqual([
      "company",
      "chief-chat",
      "teammate",
      "connection",
    ]);
    expect(checklist.total).toBe(4);
  });

  it("sends the walkthrough to AI sign-in only when no account is known to be signed in", () => {
    const walkthrough = (signals: Partial<KinOwnerSetupSignals>) => {
      const step = kinOwnerSetupChecklist({
        companyReady: true,
        aiSignedIn: false,
        chiefChatted: false,
        teammateInvited: false,
        connectionAdded: false,
        ...signals,
      }).steps.find((s) => s.id === "chief-chat")!;
      return { action: step.action, note: step.note };
    };
    const { connectAiFirst, connectAiOnComputer } = KIN_ONBOARDING_COPY;
    expect(walkthrough({})).toEqual({ action: "settings:providers", note: connectAiFirst });
    expect(walkthrough({ chiefChatted: true }).action).toBe("settings:providers");
    expect(walkthrough({ aiSignedIn: true })).toEqual({ action: "open:chief", note: undefined });
    expect(walkthrough({ aiChecking: true })).toEqual({ action: "open:chief", note: undefined });
    // A chat-only session is never told of accounts, so a working chat must stay reachable.
    expect(walkthrough({ canManageProviders: false })).toEqual({
      action: "open:chief",
      note: connectAiOnComputer,
    });
    expect(walkthrough({ canManageProviders: false, chiefChatted: true }).note).toBeUndefined();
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

  it("tailors teammate welcome actions to work access and hides Chief tile when unreachable", () => {
    expect(kinTeammateWelcomeActions({ hasTasks: true }).map((a) => a.id)).toEqual([
      "chief",
      "tasks",
      "notifications",
    ]);
    expect(kinTeammateWelcomeActions({ hasTasks: false }).map((a) => a.id)).toEqual([
      "chief",
      "notifications",
    ]);
    expect(kinTeammateWelcomeActions({ hasTasks: true, hasChief: false }).map((a) => a.id)).toEqual(
      ["tasks", "notifications"],
    );
    expect(
      kinTeammateWelcomeActions({ hasTasks: false, hasChief: false }).map((a) => a.id),
    ).toEqual(["notifications"]);
  });

  it("scopes dismissal key to environment, org, and person", () => {
    expect(kinOnboardingDismissKey("env-1", "org-1", "p-1")).toBe("env-1:org-1:p-1");
  });
});
