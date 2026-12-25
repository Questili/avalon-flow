import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { avalonPhoneSettingsRows } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { avalonPhoneSettingsGroups } from "./avalonPhoneSettings";
import {
  avalonConnectionRenameState,
  avalonNextLatched,
  avalonReadDisplay,
} from "./state/avalonFormLatch";

const read = (relativePath: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

describe("Mobile Settings IA alignment (You / Company / Agents / System)", () => {
  it("groups owner rows into Web's four sections in canonical order", () => {
    const groups = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({ ownerLevel: true, rules: true, aiAccounts: true }),
      hasHost: true,
      hasProfile: true,
      hasAppearance: true,
      hasScheduled: true,
    });

    expect(groups.map((group) => [group.id, mSource(group.title), group.items])).toEqual([
      ["you", "You", ["profile", "notifications", "appearance"]],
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
    });
    expect(member.map((group) => [group.id, group.items])).toEqual([
      ["you", ["profile", "notifications", "appearance"]],
      ["company", ["mailbox", "spacesAndBar"]],
      ["system", ["guides"]],
    ]);

    const disconnected = avalonPhoneSettingsGroups({
      rows: avalonPhoneSettingsRows({ ownerLevel: true, rules: true }),
      hasHost: false,
      hasProfile: false,
      hasAppearance: true,
      hasScheduled: false,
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
    });
    expect(handed.map((group) => [group.id, group.items])).toEqual([
      ["you", ["profile", "notifications"]],
      ["company", ["company", "team", "mailbox", "spacesAndBar"]],
      ["agents", ["agents", "scheduled", "rules"]],
      ["system", ["host", "guides"]],
    ]);
  });
});

describe("Form draft latch across live refreshes", () => {
  it("keeps the initial loaded record across background refreshes and transient nulls for the same target", () => {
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

  it("wires form latches and busy/dirty back guards on Lead, Profile, Company, and Workdays forms", () => {
    const leadForm = read("./AvalonLeadFormScreen.tsx");
    expect(leadForm).toContain("useAvalonFormLatch");
    expect(leadForm).toContain("guardBack={dirty || saving}");

    const profileScreen = read("./AvalonProfileScreen.tsx");
    expect(profileScreen).toContain("useAvalonFormLatch");
    expect(profileScreen).toContain("useAvalonPreventRemove(dirty || busy !== null");
    expect(profileScreen).toContain("guardBack={dirty || busy !== null}");

    const companyForm = read("./AvalonCompanyForm.tsx");
    expect(companyForm).toContain("useAvalonFormLatch");
    expect(companyForm).toContain("companyProfileSet.permissionStateAtom");
    expect(companyForm).toContain("useAvalonAskBeforeDiscard(dirty, undefined, saving)");
    expect(companyForm).toContain("guardBack={dirty || saving}");

    const workdaysForm = read("./AvalonWorkdays.tsx");
    expect(workdaysForm).toContain("useAvalonAskBeforeDiscard(dirty, undefined, saving)");
    expect(workdaysForm).toContain("guardBack={dirty || saving}");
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

  it("guards Connection Rename in EditForm and disables edit rows while busy on ConnectionScreen", () => {
    const formScreens = read("./connections/AvalonConnectionFormScreens.tsx");
    expect(formScreens).toContain("avalonConnectionRenameState");
    expect(formScreens).toContain("if (busy || (props.rename && detail === null)");
    expect(formScreens).toContain('renameState.phase === "failed"');
    expect(formScreens).toContain('renameState.phase === "offline"');

    const detailScreen = read("./connections/AvalonConnectionScreen.tsx");
    expect(detailScreen).toContain("AvalonWorkStaleNotice");
    expect(detailScreen).toContain("AVALON_OFFLINE_PAGE");
  });
});

describe("Confirm before clearing agent instructions", () => {
  it("opens a destructive confirmation naming the agent before clearing and handles load failure", () => {
    const source = read("./AvalonAgentInstructions.tsx");
    expect(source).toContain("Dialog.confirm(");
    expect(source).toContain("destructive: true");
    expect(source).toContain('onConfirm: () => void write("")');
    expect(source).toContain("onPress={confirmClear}");
    expect(source).not.toContain('onPress={() => void write("")}');
    expect(source).toContain("AvalonLoadFailedRow");
  });
});

describe("Honest offline, failed, and stale screen states", () => {
  it("never confuses failed or offline with loading or empty, and keeps cached data with a stale banner", () => {
    expect(avalonReadDisplay({ hasData: false, failed: true, link: "connected" })).toEqual({
      kind: "failed",
    });
    expect(avalonReadDisplay({ hasData: false, failed: true, link: "offline" })).toEqual({
      kind: "failed",
    });
    expect(avalonReadDisplay({ hasData: false, failed: false, link: "offline" })).toEqual({
      kind: "offline",
    });
    expect(avalonReadDisplay({ hasData: false, failed: false, link: "connecting" })).toEqual({
      kind: "loading",
    });
    expect(avalonReadDisplay({ hasData: true, failed: false, link: "connected" })).toEqual({
      kind: "ready",
      stale: false,
    });
    expect(avalonReadDisplay({ hasData: true, failed: true, link: "connected" })).toEqual({
      kind: "ready",
      stale: true,
    });
    expect(avalonReadDisplay({ hasData: true, failed: false, link: "offline" })).toEqual({
      kind: "ready",
      stale: true,
    });
  });

  it("wires honest gate, failed+Retry, offline, and stale banners across Teammate, Connections, Rules, Memory, and Company screens", () => {
    const teammate = read("./AvalonTeammateScreen.tsx");
    expect(teammate).toContain("if (team.gate !== null)");
    expect(teammate).toContain("AvalonLoadFailed");
    expect(teammate).toContain("AvalonWorkStaleNotice");

    const connections = read("./connections/AvalonConnectionsScreen.tsx");
    expect(connections).toContain("AvalonLoadFailed");
    expect(connections).toContain("AVALON_OFFLINE_PAGE");
    expect(connections).toContain("AvalonWorkStaleNotice");

    const rules = read("./AvalonRulesScreen.tsx");
    expect(rules).toContain('gate="offline"');
    expect(rules).toContain("AvalonWorkStaleNotice");

    const memory = read("./AvalonMemoryScreen.tsx");
    expect(memory).toContain('gate="offline"');
    expect(memory).toContain("AvalonWorkStaleNotice");
    expect(memory).toContain("AvalonLoadFailedRow");

    const company = read("./AvalonCompanyScreen.tsx");
    expect(company).toContain('gate="offline"');
    expect(company).toContain("AvalonWorkStaleNotice");
  });
});
