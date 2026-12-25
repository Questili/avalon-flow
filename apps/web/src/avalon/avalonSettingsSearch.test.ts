import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { filterCommandPaletteGroups } from "../components/CommandPalette.logic";
import {
  filterAvailableSettingsSearchItems,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "../components/settings/settingsSearch";
import { avalonSettingsShown } from "./avalonNoCode";
import { avalonSettingFound } from "./avalonSettingsSearch";

// Every row the app can offer; the Avalon web app then leaves the coding ones out.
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

// The rows Settings search offers in the Avalon Flow web app, built as
// `useCommandPaletteSettingsItems` builds them.
const rows = avalonSettingsShown(SETTINGS_SEARCH_ITEMS, true).map((item) => ({
  kind: "action" as const,
  value: `setting:${item.id}`,
  searchTerms: [
    item.title,
    SETTINGS_SECTION_LABELS[item.to],
    SETTINGS_NAV_LABELS[item.to],
    ...("searchTerms" in item ? (item.searchTerms ?? []) : []),
  ].map((term) => mSource(term)),
  title: mSource(item.title),
  icon: null,
  run: async () => undefined,
}));

const firstFound = (query: string) =>
  filterCommandPaletteGroups({
    activeGroups: [],
    query,
    isInSubmenu: false,
    projectSearchItems: [],
    settingsSearchItems: rows,
    threadSearchItems: [],
  })[0]?.items[0]?.title;

describe("Settings search for a check-in by any of its old names", () => {
  it.each(["brief", "briefs", "morning brief", "evening summary", "routine", "check-in"])(
    "%s lands on check-ins",
    (query) => {
      expect(firstFound(query)).toBe("Your check-ins");
    },
  );
});

describe("Settings search for Coding agent keys", () => {
  it.each(["coding agent keys", "mcp"])("%s finds Coding agent keys", (query) => {
    expect(firstFound(query)).toBe("Coding agent keys");
  });
});

describe("Avalon's Settings pages found by name", () => {
  it.each([
    ["memory", "Memory", "memory"],
    ["standing rules", "Standing rules", "rules"],
    ["avalon flow's computer", "Avalon Flow's computer", "host"],
  ])("%s finds %s, which opens Avalon's Settings on %s", (query, title, page) => {
    expect(firstFound(query)).toBe(title);
    const id = rows.find((row) => row.title === title)?.value.slice("setting:".length) ?? "";
    // The whole page is what was found, so it opens with no row to land on.
    expect(avalonSettingFound(id)).toEqual({ page, target: undefined });
  });

  it("opens a found setting on the page of Avalon's Settings that holds it, at its row", () => {
    // On the page its app address names.
    expect(avalonSettingFound("avalon-working-hours")).toEqual({
      page: "profile",
      target: "avalon-working-hours",
    });
    // Quiet hours lives under Notifications rather than Profile.
    expect(avalonSettingFound("avalon-quiet-hours")).toEqual({
      page: "notifications",
      target: "avalon-quiet-hours",
    });
    // On another page than its app address names.
    expect(avalonSettingFound("avalon-stop")).toEqual({ page: "agents", target: "avalon-stop" });
    // Under the anchor it shares with the app's own setting.
    expect(avalonSettingFound("avalon-notifications")).toEqual({
      page: "notifications",
      target: "thread-notifications",
    });
  });

  it("finds a page for every one of Avalon's settings, and none for the app's own", () => {
    const avalon = rows
      .map((row) => row.value.slice("setting:".length))
      .filter((id) => avalonSettingFound(id) !== null);
    expect(avalon.length).toBeGreaterThan(20);
    expect(avalonSettingFound("keybindings")).toBeNull();
    expect(avalonSettingFound("theme")).toBeNull();
  });
});
