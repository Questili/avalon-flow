import { describe, expect, it } from "@effect/vitest";
import { mSource } from "gt-i18n";

import {
  kinOnboardingDismissKey,
  kinOwnerSetupChecklist,
  kinTeammateWelcomeActions,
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
