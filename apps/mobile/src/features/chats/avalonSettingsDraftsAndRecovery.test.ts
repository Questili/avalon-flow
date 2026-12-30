import {
  avalonCompanyDraftEdit,
  avalonCompanyDraftOf,
  avalonCompanyInput,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonPhoneSettingsRows } from "@t3tools/client-runtime/avalon/avalonNavigation";
import {
  avalonWorkdaysDraftOf,
  avalonWorkdaysInput,
} from "@t3tools/client-runtime/avalon/avalonWorkdays";
import { rebaseAvalonDraft } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { avalonPhoneSettingsGroups } from "./avalonPhoneSettings";
import {
  avalonClearInstructionsConfirmRequest,
  avalonConnectionRenameState,
  avalonMissingEntityState,
  avalonNextLatched,
  avalonNextLatest,
  avalonProfileEditReady,
  avalonReadDisplay,
} from "./state/avalonFormLatch";

const ORG_ID = "org_1" as AvalonOrgId;

function makeCompanyProfile(overrides: Partial<AvalonCompanyProfile> = {}): AvalonCompanyProfile {
  return {
    orgId: ORG_ID,
    rev: 4,
    legalName: "Acme Widgets",
    tradeName: "Acme",
    address: "123 Main St",
    country: "US",
    bank: {},
    daysOff: [0, 6],
    openHours: { from: "09:00", to: "18:00" },
    holidays: [{ day: "2026-12-25", name: "Christmas Day" }],
    ...overrides,
  } as AvalonCompanyProfile;
}

describe("Mobile Settings IA alignment (You / Company / Agents / System)", () => {
  it("groups owner rows into Web's four sections in canonical order", () => {
    const groups = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({ ownerLevel: true, rules: true, aiAccounts: true }),
      hasHost: true,
      hasProfile: true,
      hasAppearance: true,
      hasScheduled: true,
      connected: true,
    });

    expect(groups.map((group) => [group.id, mSource(group.title), group.items])).toEqual([
      ["you", "You", ["profile", "devices", "thisPhone", "notifications", "appearance"]],
      ["company", "Company", ["company", "team", "mailbox", "spacesAndBar"]],
      ["agents", "Agents", ["agents", "aiAccounts", "scheduled", "rules", "memory"]],
      ["system", "System", ["host", "guides"]],
    ]);
  });

  it("omits empty sections for members without agent permissions and when disconnected", () => {
    const member = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({ ownerLevel: false }),
      hasHost: true,
      hasProfile: true,
      hasAppearance: true,
      hasScheduled: false,
      connected: true,
    });
    expect(member.map((group) => [group.id, group.items])).toEqual([
      ["you", ["profile", "devices", "thisPhone", "notifications", "appearance"]],
      ["company", ["mailbox", "spacesAndBar"]],
      ["system", ["guides"]],
    ]);

    const disconnected = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({ ownerLevel: true, rules: true }),
      hasHost: false,
      hasProfile: false,
      hasAppearance: true,
      hasScheduled: false,
      connected: false,
    });
    expect(disconnected.map((group) => [group.id, group.items])).toEqual([
      ["you", ["notifications", "appearance"]],
      ["system", ["guides"]],
    ]);
  });

  it("keeps handed-over teammate permissions in their aligned groups and hides coding-app duplicates", () => {
    const handed = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({
        ownerLevel: false,
        team: true,
        agents: true,
        rules: true,
        company: true,
      }),
      hasHost: true,
      hasProfile: true,
      hasAppearance: false,
      hasScheduled: true,
      connected: true,
    });
    expect(handed.map((group) => [group.id, group.items])).toEqual([
      ["you", ["profile", "devices", "thisPhone", "notifications"]],
      ["company", ["company", "team", "mailbox", "spacesAndBar"]],
      ["agents", ["agents", "scheduled", "rules"]],
      ["system", ["host", "guides"]],
    ]);
  });
});

describe("Form draft latch and conflict retry with live rev", () => {
  it("keeps the initial loaded record across background refreshes and transient nulls, resetting only on key change", () => {
    const first = { name: "Finance", rev: 1 };
    const refreshed = { name: "Finance updated", rev: 2 };
    const key = "env-1:org-1:agent-1";

    const initial = avalonNextLatched<typeof first>(null, key, null);
    expect(initial).toBeNull();

    const loaded = avalonNextLatched(initial, key, first);
    expect(loaded).toEqual({ key, value: first });

    // Background refresh updates or transiently clears live data: latched value stays intact.
    expect(avalonNextLatched(loaded, key, null)).toBe(loaded);
    expect(avalonNextLatched(loaded, key, refreshed)).toBe(loaded);

    // Switching to a different target resets cleanly.
    const otherKey = "env-1:org-1:agent-2";
    expect(avalonNextLatched(loaded, otherKey, null)).toBeNull();
    const other = { name: "Ops", rev: 1 };
    expect(avalonNextLatched(loaded, otherKey, other)).toEqual({ key: otherKey, value: other });
  });

  it("Company form retry after a rev 4 -> rev 5 conflict sends rev 5 without clobbering concurrent edits or resetting draft", () => {
    const key = "env-1:org_1";
    const openedProfile = makeCompanyProfile({
      rev: 4,
      legalName: "Acme Widgets",
      address: "123 Main St",
    });
    const latched = avalonNextLatched(null, key, openedProfile);
    let latest = avalonNextLatest(null, key, openedProfile);

    // User types a new legal name while leaving address untouched.
    const draft = avalonCompanyDraftEdit(
      avalonCompanyDraftOf(latched!.value),
      "legalName",
      "Acme Global LLC",
    );

    // First attempt conflicts because another device edited address and advanced rev to 5.
    const refreshedProfile = makeCompanyProfile({
      rev: 5,
      legalName: "Acme Widgets",
      address: "456 Oak Ave",
    });
    const latchedAfterConflict = avalonNextLatched(latched, key, refreshedProfile);
    latest = avalonNextLatest(latest, key, refreshedProfile);

    // Transient disconnect after conflict refresh keeps latest rev 5 intact too.
    latest = avalonNextLatest(latest, key, null);

    expect(latchedAfterConflict).toBe(latched);
    expect(latest?.value.rev).toBe(5);

    const moved = rebaseAvalonDraft(
      avalonCompanyDraftOf(latchedAfterConflict!.value),
      draft,
      avalonCompanyDraftOf(latest!.value),
    );
    expect(moved.changed).toBe(true);
    const rebasedDraft = moved.changed ? moved.draft : draft;
    expect(rebasedDraft.address).toBe("456 Oak Ave");
    expect(rebasedDraft.legalName).toBe("Acme Global LLC");
    const retry = avalonCompanyInput(ORG_ID, latest!.value, rebasedDraft);
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.input).toEqual({
        orgId: ORG_ID,
        rev: 5,
        legalName: "Acme Global LLC",
      });
      // Untouched field (`address`) is NOT sent, so the concurrent edit to "456 Oak Ave" is preserved.
      expect(retry.input).not.toHaveProperty("address");
    }
    // User's typed draft stays untouched.
    expect(draft.legalName).toBe("Acme Global LLC");
  });

  it("Workdays form retry after a rev 4 -> rev 5 conflict sends rev 5 with only the user's edited fields", () => {
    const key = "env-1:org_1";
    const openedProfile = makeCompanyProfile({
      rev: 4,
      daysOff: [0, 6],
      holidays: [{ day: "2026-12-25", name: "Christmas Day" }],
    });
    const latched = avalonNextLatched(null, key, openedProfile);
    let latest = avalonNextLatest(null, key, openedProfile);

    const draft = {
      ...avalonWorkdaysDraftOf(latched!.value),
      daysOff: [5, 6],
    };

    // Another device updates holidays and moves rev from 4 to 5.
    const refreshedProfile = makeCompanyProfile({
      rev: 5,
      daysOff: [0, 6],
      holidays: [
        { day: "2026-12-25", name: "Christmas Day" },
        { day: "2027-01-01", name: "New Year's Day" },
      ],
    });
    const latchedAfterConflict = avalonNextLatched(latched, key, refreshedProfile);
    latest = avalonNextLatest(latest, key, refreshedProfile);

    const moved = rebaseAvalonDraft(
      avalonWorkdaysDraftOf(latchedAfterConflict!.value),
      draft,
      avalonWorkdaysDraftOf(latest!.value),
    );
    expect(moved.changed).toBe(true);
    const rebasedDraft = moved.changed ? moved.draft : draft;
    const retry = avalonWorkdaysInput(ORG_ID, latest!.value, rebasedDraft, mSource);
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.input).toEqual({
        orgId: ORG_ID,
        rev: 5,
        daysOff: [5, 6],
      });
      expect(retry.input).not.toHaveProperty("holidays");
    }
  });

  it("waits for viewerKnown before opening Profile edit so a cold open never latches mine=false", () => {
    const profile = { personId: "per_1", displayName: "Rhea", canEdit: true };
    const holding = { isOwner: true };

    // Cold open: profile arrived from cache with canEdit=true before host probe resolved viewer.
    expect(
      avalonProfileEditReady({
        viewerKnown: false,
        environmentId: "env-1",
        orgId: "org-1",
        profile,
        mayEdit: true,
        mine: false,
        quietOnly: false,
        holding,
      }),
    ).toBeNull();

    // Once viewerKnown resolves to true, latches with mine=true so "How to talk to me" is shown.
    expect(
      avalonProfileEditReady({
        viewerKnown: true,
        environmentId: "env-1",
        orgId: "org-1",
        profile,
        mayEdit: true,
        mine: true,
        quietOnly: false,
        holding,
      }),
    ).toEqual({
      environmentId: "env-1",
      orgId: "org-1",
      profile,
      mine: true,
      holding,
    });
  });
});

describe("Connection Rename load guard", () => {
  it("blocks submit while loading, offline, or failed, and enables Save only once loaded and non-empty", () => {
    expect(
      avalonConnectionRenameState({
        loadedLabel: null,
        typed: null,
        failed: false,
        link: "connected",
        busy: false,
      }),
    ).toEqual({
      phase: "loading",
      initial: "",
      shown: "",
      dirty: false,
      canSave: false,
      guardBack: false,
    });

    expect(
      avalonConnectionRenameState({
        loadedLabel: null,
        typed: "Injected",
        failed: false,
        link: "offline",
        busy: false,
      }),
    ).toMatchObject({ phase: "offline", canSave: false, dirty: false });

    expect(
      avalonConnectionRenameState({
        loadedLabel: null,
        typed: null,
        failed: true,
        link: "connected",
        busy: false,
      }),
    ).toMatchObject({ phase: "failed", canSave: false, dirty: false });

    expect(
      avalonConnectionRenameState({
        loadedLabel: "Billing Mail",
        typed: null,
        failed: false,
        link: "connected",
        busy: false,
      }),
    ).toEqual({
      phase: "ready",
      initial: "Billing Mail",
      shown: "Billing Mail",
      dirty: false,
      canSave: true,
      guardBack: false,
    });

    expect(
      avalonConnectionRenameState({
        loadedLabel: "Billing Mail",
        typed: "   ",
        failed: false,
        link: "connected",
        busy: false,
      }),
    ).toMatchObject({ phase: "ready", dirty: true, canSave: false, guardBack: true });

    expect(
      avalonConnectionRenameState({
        loadedLabel: "Billing Mail",
        typed: "Finance Mail",
        failed: false,
        link: "connected",
        busy: true,
      }),
    ).toMatchObject({ phase: "ready", dirty: true, canSave: false, guardBack: true });
  });
});

describe("Confirm before clearing agent instructions", () => {
  it("builds a destructive confirmation naming the agent and only runs onConfirm when confirmed", () => {
    let cleared = 0;
    const onConfirm = () => {
      cleared += 1;
    };

    // Blocked while already saving/clearing.
    expect(
      avalonClearInstructionsConfirmRequest({
        busy: true,
        title: "Clear instructions for Finance?",
        message: "Your saved instructions for Finance will be removed.",
        confirmText: "Clear",
        cancelText: "Cancel",
        onConfirm,
      }),
    ).toBeNull();

    // Idle tap produces a destructive confirm request without clearing immediately.
    const request = avalonClearInstructionsConfirmRequest({
      busy: false,
      title: "Clear instructions for Finance?",
      message: "Your saved instructions for Finance will be removed.",
      confirmText: "Clear",
      cancelText: "Cancel",
      onConfirm,
    });
    expect(request).not.toBeNull();
    expect(request?.destructive).toBe(true);
    expect(request?.title).toContain("Finance");
    expect(cleared).toBe(0);

    request?.onConfirm();
    expect(cleared).toBe(1);
  });
});

describe("Honest offline, failed, stale, and missing-entity states", () => {
  it("surfaces stale banner on cached Team/Teammate/list data after a failed refresh or offline transition", () => {
    // Initial load failure vs cached refresh failure (using raw readFailed, never masked by hasData).
    expect(avalonReadDisplay({ hasData: false, failed: true, link: "connected" })).toEqual({
      kind: "failed",
    });
    expect(avalonReadDisplay({ hasData: true, failed: true, link: "connected" })).toEqual({
      kind: "ready",
      stale: true,
    });
    expect(avalonReadDisplay({ hasData: true, failed: false, link: "offline" })).toEqual({
      kind: "ready",
      stale: true,
    });
    expect(avalonReadDisplay({ hasData: true, failed: false, link: "connected" })).toEqual({
      kind: "ready",
      stale: false,
    });
    expect(avalonReadDisplay({ hasData: false, failed: false, link: "offline" })).toEqual({
      kind: "offline",
    });
    expect(avalonReadDisplay({ hasData: false, failed: false, link: "connecting" })).toEqual({
      kind: "loading",
    });
  });

  it("never claims a teammate or profile is gone when offline or when refresh failed with a stale cache", () => {
    // Cached list lacks the person while offline -> offline, NOT gone.
    expect(avalonMissingEntityState({ hasList: true, failed: false, link: "offline" })).toBe(
      "offline",
    );
    // Cached list lacks the person after a failed refresh -> failed + Retry, NOT gone.
    expect(avalonMissingEntityState({ hasList: true, failed: true, link: "connected" })).toBe(
      "failed",
    );
    // No list yet while offline -> offline (never spins forever).
    expect(avalonMissingEntityState({ hasList: false, failed: false, link: "offline" })).toBe(
      "offline",
    );
    // No list yet while connecting -> loading.
    expect(avalonMissingEntityState({ hasList: false, failed: false, link: "connecting" })).toBe(
      "loading",
    );
    // Fresh online list loaded and person genuinely absent -> gone.
    expect(avalonMissingEntityState({ hasList: true, failed: false, link: "connected" })).toBe(
      "gone",
    );
  });
});
