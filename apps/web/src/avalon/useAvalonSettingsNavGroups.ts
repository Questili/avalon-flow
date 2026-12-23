import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import type { settingsNavGroups, SettingsSearchItem } from "../components/settings/settingsSearch";
import { avalonClient } from "./avalonClient";
import { avalonListShownAt } from "./avalonListSwitch";
import { AVALON_CODING_SETTINGS } from "./avalonNoCode";
import { avalonSettingsSearchHidden } from "./avalonSettingsSearch";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";
import { avalonHostKeptTarget, avalonHostTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonSectionOn } from "./useAvalonShell";

type SettingsNavGroups = ReturnType<typeof settingsNavGroups>;

export function useAvalonSettingsNavGroups(groups: SettingsNavGroups, pathname: string) {
  const overAvalon = useAvalonHost()._tag === "host" && avalonListShownAt(pathname) === "avalon";
  return avalonSettingsNavGroups(groups, { overAvalon, avalonOnly: AVALON_WEB_ONLY });
}

export function useAvalonSettingsSearchHidden() {
  const avalonHost = useAvalonHost();
  const dealsOn = useAvalonSectionOn(
    avalonHostKeptTarget(avalonHost)?.environmentId ?? null,
    "deals",
  );
  // Search finds no page the sidebar leaves out over Avalon.
  const pathname = useLocation({ select: (location) => location.pathname });
  const codingPagesHidden = avalonHost._tag === "host" && avalonListShownAt(pathname) === "avalon";
  const hidden = avalonSettingsSearchHidden({
    host: avalonHost._tag === "host",
    dealsOn,
    codingPagesHidden,
  });
  // Connections is personal too; each company mail row needs its own owner-level list grant.
  const environmentId = avalonHostTarget(avalonHost)?.environmentId ?? null;
  const bank = useAtomValue(avalonClient.bankSendersList.permissionAtom(environmentId));
  const bills = useAtomValue(avalonClient.billSendersList.permissionAtom(environmentId));
  // Anyone lists their own rules; search offers them to whoever holds a mailbox to make one in.
  const rules = useAtomValue(avalonClient.mailRuleResume.permissionAtom(environmentId));
  return (item: SettingsSearchItem) =>
    hidden(item) ||
    (!bank && item.id === "avalon-bank-senders") ||
    (!bills && item.id === "avalon-bill-senders") ||
    (!rules && item.id === "avalon-mail-rules");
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
