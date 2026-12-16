import { describe, expect, it } from "vite-plus/test";

import {
  filterAvailableSettingsSearchItems,
  settingsNavGroups,
} from "../components/settings/settingsSearch";
import {
  KIN_CODING_SETTINGS,
  KIN_CODING_SETTING_ROWS,
  kinKeyListed,
  kinKeyShown,
  kinCodingLanding,
  kinSettingHidden,
  kinSettingsShown,
} from "./kinNoCode";
import { KIN_SETTINGS_SEARCH_ITEMS, kinSettingsSearchHidden } from "./kinSettingsSearch";
import { kinSettingsNavGroups } from "./useKinSettingsNavGroups";

const SETTINGS_SEARCH_ITEMS = filterAvailableSettingsSearchItems({
  hasCloudPublicConfig: true,
  hasEnvironment: true,
  hasPrimaryEnvironment: true,
  hasProviderSettingsEnvironment: true,
  canManageLocalBackend: true,
  isWslSettingsRowVisible: true,
  hasThreadAutoSettlement: true,
  managedTunnelActive: true,
  hasPeerLinkHost: true,
  hasFastWorktreeCheckoutEnvironment: true,
  hasAgentFeedbackEnvironment: true,
  hasTextGeneratorsEnvironment: true,
  hasSecretProvidersEnvironment: true,
  hasMcpGatewayEnvironment: true,
});

const HELPER = "thread:delegated-task:command%3Amcp%3Aa1%3Adelegate-task%3Ab2";

describe("kinCodingLanding", () => {
  it.each([
    ["/kin", null],
    ["/kin/env-1/kin-default/chat-1", null],
    ["/settings/providers", null],
    ["/settings/general", null],
    ["/settings/worktrees", { stray: null, settings: true }],
    ["/settings/archived/", { stray: null, settings: true }],
    ["/usage", null],
    ["/pair", null],
    ["/kin/invite", null],
    ["/", { stray: null }],
    ["/new", { stray: null }],
    ["/draft/draft-1", { stray: null }],
    ["/projects/env-1%2Fproject-1", { stray: null }],
    ["/pull-requests", { stray: null }],
    ["/issues", { stray: null }],
    [
      `/env-1/${encodeURIComponent(HELPER)}`,
      { stray: { environmentId: "env-1", threadId: HELPER } },
    ],
    ["/threads/env-1/kin%3A01ABC", { stray: { environmentId: "env-1", threadId: "kin:01ABC" } }],
  ] as const)("%s", (pathname, landing) => {
    expect(kinCodingLanding(pathname)).toEqual(landing);
  });
});

describe("the Kin web app's settings", () => {
  const groups = settingsNavGroups(true, true);
  const paths = (shown: typeof groups) => shown.flatMap((group) => group.paths);

  it("lists and finds no coding settings page, and keeps the rest", () => {
    const listed = paths(kinSettingsNavGroups(groups, { overKin: true, kinOnly: true }));
    for (const hidden of ["/settings/worktrees", "/settings/diffs", "/settings/archived"]) {
      expect(listed).not.toContain(hidden);
    }
    expect(listed).toEqual(
      expect.arrayContaining(["/settings/providers", "/settings/appearance", "/settings/about"]),
    );
    expect(paths(groups).filter((path) => !listed.includes(path))).toMatchInlineSnapshot(`
      [
        "/settings/chat",
        "/settings/diffs",
        "/settings/voice",
        "/settings/snap-shot",
        "/settings/tools",
        "/settings/threads",
        "/settings/browser",
        "/settings/devices",
        "/settings/scheduled-tasks",
        "/settings/projects",
        "/settings/source-control",
        "/settings/worktrees",
        "/settings/labs",
        "/settings/archived",
      ]
    `);
    expect(
      kinSettingsShown([{ to: "/settings/threads" }, { to: "/settings/keybindings" }], true),
    ).toEqual([{ to: "/settings/keybindings" }]);
  });

  it("over Avalon Flow in the full app, offers no coding page until Developer mode is on", () => {
    const overKin = paths(kinSettingsNavGroups(groups, { overKin: true, kinOnly: false }));
    for (const hidden of ["/settings/devices", "/settings/browser", "/settings/worktrees"])
      expect(overKin).not.toContain(hidden);
    expect(overKin).toEqual(
      expect.arrayContaining(["/settings/providers", "/settings/access", "/settings/about"]),
    );
    const developer = paths(
      kinSettingsNavGroups(groups, { overKin: true, kinOnly: false, developer: true }),
    );
    expect(developer).toContain("/settings/devices");
    expect(developer).not.toContain("/settings/scheduled-tasks");
  });

  it("leaves T3 Code's own build as it was", () => {
    expect(kinSettingsNavGroups(groups, { overKin: false, kinOnly: false })).toBe(groups);
    const items = [{ to: "/settings/threads" }];
    expect(kinSettingsShown(items, false)).toBe(items);
  });

  const KIN_SEARCH_IDS = new Set<string>(KIN_SETTINGS_SEARCH_ITEMS.map((item) => item.id));
  const rowsByPage = (items: ReadonlyArray<{ readonly id: string; readonly to: string }>) => {
    const pages: Record<string, Array<string>> = {};
    for (const item of items) {
      if (item.id.startsWith("keybinding-") || KIN_SEARCH_IDS.has(item.id)) continue;
      (pages[item.to] ??= []).push(item.id);
    }
    for (const rows of Object.values(pages)) rows.sort();
    return pages;
  };

  it("draws and finds only the rows of kept pages that serve Kin", () => {
    const shown = kinSettingsShown(SETTINGS_SEARCH_ITEMS, true);
    expect(shown.every((item) => !KIN_CODING_SETTINGS.has(item.to))).toBe(true);
    expect(rowsByPage(shown)).toMatchInlineSnapshot(`
      {
        "/settings/about": [
          "app-version",
          "open-source-licenses",
          "privacy-policy",
          "update-track",
          "welcome-page",
        ],
        "/settings/access": [
          "connect-device-approval",
          "connections-environment",
          "environment-icon",
          "hold-webhooks-while-offline",
          "network-access",
          "publish-agent-activity",
          "t3-connect",
          "tailscale-https",
          "wsl-backend",
        ],
        "/settings/appearance": [
          "code-font",
          "color-scheme",
          "environment-identification",
          "font-smoothing",
          "interface-font",
          "math-rendering",
          "minimap-system-audio",
          "panel-animations",
          "setting-appearance-contrast",
          "setting-glass-opacity",
          "theme",
          "word-wrap",
        ],
        "/settings/connections": [
          "local-environment",
          "remote-environments",
        ],
        "/settings/diagnostics": [
          "telemetry-export",
        ],
        "/settings/general": [
          "language",
          "quit-confirmation",
          "time-format",
          "usage-limits-show-used",
        ],
        "/settings/keybindings": [
          "keybindings",
        ],
        "/settings/maintenance": [
          "background-activity",
          "continue-threads-after-server-update",
          "diagnostics",
          "keep-awake-while-agents-work",
          "provider-update-checks",
          "storage-artifacts",
          "storage-delete-now",
        ],
        "/settings/providers": [
          "compact-idle-threads",
          "provider-auto-update",
          "provider-health-check-interval",
          "providers",
          "usage-providers",
        ],
        "/settings/secrets": [
          "secret-providers",
          "secret-providers-add",
        ],
      }
    `);
    expect(shown.filter((item) => item.id.startsWith("keybinding-")).map((item) => item.id))
      .toMatchInlineSnapshot(`
        [
          "keybinding-appearance.cycle",
          "keybinding-commandPalette.toggle",
          "keybinding-workspace.focusNext",
          "keybinding-workspace.focusPrevious",
          "keybinding-navigation.back",
          "keybinding-navigation.forward",
          "keybinding-kin.developer",
          "keybinding-sidebar.toggle",
          "keybinding-kin.switchList",
          "keybinding-themeEditor.toggle",
          "keybinding-theme.select",
          "keybinding-usage.cost",
          "keybinding-usage.limits",
          "keybinding-usage.period.month",
          "keybinding-usage.period.week",
          "keybinding-usage.period.quarter",
          "keybinding-usage.period.day",
          "keybinding-usage.open",
          "keybinding-usage.tokens",
        ]
      `);
    for (const id of KIN_CODING_SETTING_ROWS) expect(kinSettingHidden(id, true)).toBe(true);
    expect(kinKeyShown("composer.previousWorktree", true)).toBe(false);
    expect(kinKeyShown("commandPalette.toggle", true)).toBe(true);
  });

  it("lists the developer panel's shortcut only to someone who can open the panel", () => {
    for (const kinOnly of [true, false]) {
      expect(kinKeyListed("kin.developer", true, kinOnly)).toBe(true);
      expect(kinKeyListed("kin.developer", false, kinOnly)).toBe(false);
      expect(kinKeyListed("commandPalette.toggle", false, kinOnly)).toBe(true);
    }
  });

  it("over Avalon Flow, search finds no coding page until Developer mode is on", () => {
    const over = (codingPagesHidden: boolean) =>
      SETTINGS_SEARCH_ITEMS.filter(
        kinSettingsSearchHidden({ host: true, dealsOn: true, codingPagesHidden }, false),
      ).map((item) => item.to);
    expect(over(true)).toEqual(
      expect.arrayContaining(["/settings/devices", "/settings/worktrees"]),
    );
    expect(over(true).every((to) => KIN_CODING_SETTINGS.has(to))).toBe(true);
    expect(over(false)).toEqual([]);
  });

  it("draws every row of every page in T3 Code's own build", () => {
    expect(kinSettingsShown(SETTINGS_SEARCH_ITEMS, false)).toBe(SETTINGS_SEARCH_ITEMS);
    const hidden = kinSettingsSearchHidden({ host: true, dealsOn: true }, false);
    expect(SETTINGS_SEARCH_ITEMS.filter(hidden)).toEqual([]);
    const anchors = [
      ...SETTINGS_SEARCH_ITEMS.map((item) => item.id),
      ...KIN_CODING_SETTING_ROWS,
      "confirmations",
    ];
    expect(anchors.filter((id) => kinSettingHidden(id, false))).toEqual([]);
    expect(kinKeyShown("composer.previousWorktree", false)).toBe(true);
  });
});
