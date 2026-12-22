import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { filterCommandPaletteGroups } from "../components/CommandPalette.logic";
import {
  filterAvailableSettingsSearchItems,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "../components/settings/settingsSearch";
import { kinSettingsShown } from "./kinNoCode";
import { kinSettingFound } from "./kinSettingsSearch";

// Every row the app can offer; the Kin web app then leaves the coding ones out.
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
const rows = kinSettingsShown(SETTINGS_SEARCH_ITEMS, true).map((item) => ({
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
      expect(firstFound(query)).toMatch(/^(Check-ins|Your check-ins)$/);
    },
  );
});

describe("Settings search for Coding agent keys", () => {
  it.each(["coding agent keys", "mcp"])("%s finds Coding agent keys", (query) => {
    expect(firstFound(query)).toBe("Coding agent keys");
  });
});

describe("Kin's Settings pages found by name", () => {
  it.each([
    ["memory", "Memory", "memory"],
    ["standing rules", "Standing rules", "rules"],
    ["avalon flow's computer", "Avalon Flow's computer", "host"],
  ])("%s finds %s, which opens Kin's Settings on %s", (query, title, page) => {
    expect(firstFound(query)).toBe(title);
    const id = rows.find((row) => row.title === title)?.value.slice("setting:".length) ?? "";
    // The whole page is what was found, so it opens with no row to land on.
    expect(kinSettingFound(id)).toEqual({ page, target: undefined });
  });

  it("opens a found setting on the page of Kin's Settings that holds it, at its row", () => {
    // On the page its app address names.
    expect(kinSettingFound("kin-quiet-hours")).toEqual({
      page: "profile",
      target: "kin-quiet-hours",
    });
    // On another page than its app address names.
    expect(kinSettingFound("kin-stop")).toEqual({ page: "agents", target: "kin-stop" });
    // Under the anchor it shares with the app's own setting.
    expect(kinSettingFound("kin-notifications")).toEqual({
      page: "notifications",
      target: "thread-notifications",
    });
  });

  it("finds a page for every one of Kin's settings, and none for the app's own", () => {
    const kin = rows
      .map((row) => row.value.slice("setting:".length))
      .filter((id) => kinSettingFound(id) !== null);
    expect(kin.length).toBeGreaterThan(20);
    expect(kinSettingFound("keybindings")).toBeNull();
    expect(kinSettingFound("theme")).toBeNull();
  });
});
