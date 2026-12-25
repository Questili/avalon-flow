// oxlint-disable effecttsgo/node-builtin-import -- checks the index against the pages on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { filterCommandPaletteGroups } from "../components/CommandPalette.logic";
import {
  filterAvailableSettingsSearchItems,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "../components/settings/settingsSearch";
import { avalonSettingsShown } from "./avalonNoCode";
import {
  AVALON_SETTINGS_SEARCH_ITEMS,
  avalonSettingFound,
  avalonSettingOpens,
} from "./avalonSettingsSearch";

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

describe("Settings search for what Devices & sign-in holds", () => {
  it.each([
    ["link a device", "Link a device", "avalon-devices"],
    ["recovery code", "Recovery code", "avalon-recovery"],
    ["coding agent keys", "Coding agent keys", "avalon-coding-agent-keys"],
    ["sign out of this browser", "Sign out of this browser", "avalon-sign-out"],
  ])("%s lands on its row there", (query, title, target) => {
    expect(firstFound(query)).toBe(title);
    const id = rows.find((row) => row.title === title)?.value.slice("setting:".length) ?? "";
    expect(avalonSettingFound(id)).toEqual({ page: "devices", target });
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
    expect(avalon.length).toBe(AVALON_SETTINGS_SEARCH_ITEMS.length);
    expect(avalonSettingFound("keybindings")).toBeNull();
    expect(avalonSettingFound("theme")).toBeNull();
  });
});

describe("the settings a search offers", () => {
  it("draws a row for every one it lands on", () => {
    const pages = NodeFS.readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
      .map((file) => NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8"))
      .join("\n");
    const undrawn = AVALON_SETTINGS_SEARCH_ITEMS.flatMap(({ id }) => {
      const target = avalonSettingFound(id)?.target;
      return target === undefined || pages.includes(`"${target}"`) ? [] : [target];
    });
    expect(undrawn).toEqual([]);
  });

  it("leaves out what a person's pages don't hold, and what a held page doesn't show", () => {
    const member = { pages: new Set(["profile", "connections"] as const), absent: {} };
    expect(avalonSettingOpens("avalon-own-mail", member)).toEqual({
      page: "connections",
      target: "avalon-own-mail",
      open: undefined,
    });
    // The company's mail rules have a subpage; a teammate's own are on Connections itself.
    expect(avalonSettingOpens("avalon-mail-rules", member)?.open).toBe("mail-rules");
    expect(
      avalonSettingOpens("avalon-mail-rules", {
        ...member,
        absent: { "avalon-other-services": true },
      }),
    ).toEqual({ page: "connections", target: "avalon-mail-rules", open: undefined });
    expect(avalonSettingOpens("avalon-invite", member)).toBeNull();
    const company = new Set(["company", "host"] as const);
    expect(avalonSettingOpens("avalon-daily-limit", { pages: company, absent: {} })).not.toBeNull();
    // Limits switched off on the host: the row isn't there to land on.
    expect(
      avalonSettingOpens("avalon-daily-limit", {
        pages: company,
        absent: { "avalon-daily-limit": true },
      }),
    ).toBeNull();
    expect(avalonSettingOpens("avalon-stop", { pages: company, absent: {} })?.page).toBe("company");
  });
});
