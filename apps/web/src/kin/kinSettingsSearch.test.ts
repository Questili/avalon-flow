import { mFallback } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { filterCommandPaletteGroups } from "../components/CommandPalette.logic";
import {
  filterAvailableSettingsSearchItems,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "../components/settings/settingsSearch";
import { kinSettingsShown } from "./kinNoCode";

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
  ].map((term) => mFallback(term)),
  title: mFallback(item.title),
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
