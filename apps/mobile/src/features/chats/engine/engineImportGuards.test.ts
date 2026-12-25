import { describe, expect, it } from "vite-plus/test";

import {
  engineImportConfirmChooseAnother,
  engineImportExitGuard,
  engineImportHandleBeforeRemove,
} from "./engineImportGuards";

const idle = {
  pastedText: "",
  hasReview: false,
  hasBook: false,
  hasApplied: false,
  isLocked: false,
  busy: null,
} as const;

describe("engine import exit guards", () => {
  it("guards Back when unsaved pasted rows are typed in Choose, but ignores blank whitespace", () => {
    expect(engineImportExitGuard(idle)).toBe("none");
    expect(engineImportExitGuard({ ...idle, pastedText: "   \n\t  " })).toBe("none");
    expect(
      engineImportExitGuard({ ...idle, pastedText: "Name\tEmail\nOrbit Studio\ta@o.test" }),
    ).toBe("discard");
    // Pasted rows stay guarded even if a workbook check failed before any review succeeded.
    expect(engineImportExitGuard({ ...idle, pastedText: "Name\nOrbit", hasBook: true })).toBe(
      "discard",
    );
    // Once finished or prompting for password, no pasted-rows guard remains.
    expect(engineImportExitGuard({ ...idle, pastedText: "Name\nOrbit", hasApplied: true })).toBe(
      "none",
    );
    expect(engineImportExitGuard({ ...idle, pastedText: "Name\nOrbit", isLocked: true })).toBe(
      "none",
    );
  });

  it("guards Back while a review is active and switches to the in-progress guard during apply", () => {
    expect(engineImportExitGuard({ ...idle, hasReview: true })).toBe("discard");
    expect(engineImportExitGuard({ ...idle, hasReview: true, busy: "checking" })).toBe("discard");
    expect(engineImportExitGuard({ ...idle, hasReview: true, busy: "importing" })).toBe(
      "importing",
    );
    expect(engineImportExitGuard({ ...idle, hasReview: false, busy: "importing" })).toBe(
      "importing",
    );
    expect(engineImportExitGuard({ ...idle, hasApplied: true, busy: null })).toBe("none");
  });

  it("routes beforeRemove to discard or importing alerts and only dispatches when confirmed", () => {
    const events: Array<string> = [];
    const callbacks: Array<() => void> = [];

    // Unguarded exits dispatch immediately.
    engineImportHandleBeforeRemove({
      guard: "none",
      onDispatch: () => events.push("dispatch"),
      onAlertDiscard: () => events.push("discard-alert"),
      onAlertImporting: () => events.push("importing-alert"),
    });
    expect(events).toEqual(["dispatch"]);

    // Unsaved pasted rows or active review require discard confirmation.
    events.length = 0;
    callbacks.length = 0;
    engineImportHandleBeforeRemove({
      guard: "discard",
      onDispatch: () => events.push("dispatch"),
      onAlertDiscard: (onConfirm) => {
        events.push("discard-alert");
        callbacks.push(onConfirm);
      },
      onAlertImporting: () => events.push("importing-alert"),
    });
    expect(events).toEqual(["discard-alert"]);
    callbacks[0]?.();
    expect(events).toEqual(["discard-alert", "dispatch"]);

    // In-flight apply triggers the importing alert instead of silently dismissing.
    events.length = 0;
    callbacks.length = 0;
    engineImportHandleBeforeRemove({
      guard: "importing",
      onDispatch: () => events.push("dispatch"),
      onAlertDiscard: () => events.push("discard-alert"),
      onAlertImporting: (onConfirm) => {
        events.push("importing-alert");
        callbacks.push(onConfirm);
      },
    });
    expect(events).toEqual(["importing-alert"]);
    callbacks[0]?.();
    expect(events).toEqual(["importing-alert", "dispatch"]);
  });

  it("confirms Choose another file when a review is active and discards immediately when none is", () => {
    const events: Array<string> = [];
    const callbacks: Array<() => void> = [];

    engineImportConfirmChooseAnother({
      hasReview: false,
      onDiscard: () => events.push("startOver"),
      confirm: () => events.push("confirm"),
    });
    expect(events).toEqual(["startOver"]);

    events.length = 0;
    callbacks.length = 0;
    engineImportConfirmChooseAnother({
      hasReview: true,
      onDiscard: () => events.push("startOver"),
      confirm: (onConfirm) => {
        events.push("confirm");
        callbacks.push(onConfirm);
      },
    });
    expect(events).toEqual(["confirm"]);
    callbacks[0]?.();
    expect(events).toEqual(["confirm", "startOver"]);

    // Also confirms when no review succeeded yet (e.g. failed workbook check) if pastedText is non-blank.
    events.length = 0;
    callbacks.length = 0;
    engineImportConfirmChooseAnother({
      hasReview: false,
      pastedText: "Name\nOrbit",
      onDiscard: () => events.push("startOver"),
      confirm: (onConfirm) => {
        events.push("confirm");
        callbacks.push(onConfirm);
      },
    });
    expect(events).toEqual(["confirm"]);
    callbacks[0]?.();
    expect(events).toEqual(["confirm", "startOver"]);
  });
});
