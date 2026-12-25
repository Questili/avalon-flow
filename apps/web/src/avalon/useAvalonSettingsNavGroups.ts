import { useLocation } from "@tanstack/react-router";
import type { settingsNavGroups, SettingsSearchItem } from "../components/settings/settingsSearch";
import { avalonListShownAt } from "./avalonListSwitch";
import { AVALON_CODING_SETTINGS } from "./avalonNoCode";
import {
  avalonSettingFound,
  avalonSettingOpens,
  avalonSettingsSearchHidden,
} from "./avalonSettingsSearch";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";
import { useAvalonHost } from "./useAvalonHost";
import { useAvalonSettingsReach } from "./useAvalonSettingsReach";

type SettingsNavGroups = ReturnType<typeof settingsNavGroups>;

export function useAvalonSettingsNavGroups(groups: SettingsNavGroups, pathname: string) {
  const overAvalon = useAvalonHost()._tag === "host" && avalonListShownAt(pathname) === "avalon";
  return avalonSettingsNavGroups(groups, { overAvalon, avalonOnly: AVALON_WEB_ONLY });
}

export function useAvalonSettingsSearchHidden() {
  const avalonHost = useAvalonHost();
  // Search finds no page the sidebar leaves out over Avalon.
  const pathname = useLocation({ select: (location) => location.pathname });
  const codingPagesHidden = avalonHost._tag === "host" && avalonListShownAt(pathname) === "avalon";
  const hidden = avalonSettingsSearchHidden({
    host: avalonHost._tag === "host",
    codingPagesHidden,
  });
  const reach = useAvalonSettingsReach();
  return (item: SettingsSearchItem) =>
    hidden(item) ||
    (avalonSettingFound(item.id) !== null && avalonSettingOpens(item.id, reach) === null);
}

export function avalonSettingsNavGroups(
  groups: SettingsNavGroups,
  { overAvalon, avalonOnly }: { readonly overAvalon: boolean; readonly avalonOnly: boolean },
): SettingsNavGroups {
  if (!overAvalon && !avalonOnly) return groups;
  const hidden = (path: string) =>
    AVALON_CODING_SETTINGS.has(path) || path === "/settings/scheduled-tasks";
  return groups
    .map((group) => ({ ...group, paths: group.paths.filter((path) => !hidden(path)) }))
    .filter((group) => group.paths.length > 0);
}
