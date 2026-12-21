import { describe, expect, it } from "@effect/vitest";

import {
  kinOnboardingDismissKey,
  kinOwnerSetupChecklist,
  kinTeammateWelcomeActions,
} from "./kinOnboarding.ts";

describe("kinOnboarding", () => {
  it("computes live owner checklist progress from workspace signals", () => {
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

    const complete = kinOwnerSetupChecklist({
      companyReady: true,
      aiSignedIn: true,
      chiefChatted: true,
      teammateInvited: true,
      connectionAdded: true,
    });
    expect(complete.allDone).toBe(true);
    expect(complete.completed).toBe(5);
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

  it("tailors teammate welcome actions to work access", () => {
    expect(kinTeammateWelcomeActions({ hasTasks: true }).map((a) => a.id)).toEqual([
      "chief",
      "tasks",
      "notifications",
    ]);
    expect(kinTeammateWelcomeActions({ hasTasks: false }).map((a) => a.id)).toEqual([
      "chief",
      "notifications",
    ]);
  });

  it("scopes dismissal key to environment, org, and person", () => {
    expect(kinOnboardingDismissKey("env-1", "org-1", "p-1")).toBe("env-1:org-1:p-1");
  });
});
