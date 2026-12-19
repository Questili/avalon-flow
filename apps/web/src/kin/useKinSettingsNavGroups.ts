import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import type { settingsNavGroups, SettingsSearchItem } from "../components/settings/settingsSearch";
import { kinClient } from "./kinClient";
import { kinListShownAt } from "./kinListSwitch";
import { KIN_CODING_SETTINGS } from "./kinNoCode";
import { kinSettingsSearchHidden } from "./kinSettingsSearch";
import { KIN_WEB_ONLY } from "./kinWebOnly";
import { kinHostKeptTarget, kinHostTarget, useKinHost } from "./useKinHost";
import { useKinSectionOn } from "./useKinShell";

type SettingsNavGroups = ReturnType<typeof settingsNavGroups>;

export function useKinSettingsNavGroups(groups: SettingsNavGroups, pathname: string) {
  const overKin = useKinHost()._tag === "host" && kinListShownAt(pathname) === "kin";
  return kinSettingsNavGroups(groups, { overKin, kinOnly: KIN_WEB_ONLY });
}

export function useKinSettingsSearchHidden() {
  const kinHost = useKinHost();
  const dealsOn = useKinSectionOn(kinHostKeptTarget(kinHost)?.environmentId ?? null, "deals");
  // Search finds no page the sidebar leaves out over Kin.
  const pathname = useLocation({ select: (location) => location.pathname });
  const codingPagesHidden = kinHost._tag === "host" && kinListShownAt(pathname) === "kin";
  const hidden = kinSettingsSearchHidden({
    host: kinHost._tag === "host",
    dealsOn,
    codingPagesHidden,
  });
  // Connections is personal too; each company mail row needs its own owner-level list grant.
  const environmentId = kinHostTarget(kinHost)?.environmentId ?? null;
  const bank = useAtomValue(kinClient.bankSendersList.permissionAtom(environmentId));
  const bills = useAtomValue(kinClient.billSendersList.permissionAtom(environmentId));
  // Anyone lists their own rules; search offers them to whoever holds a mailbox to make one in.
  const rules = useAtomValue(kinClient.mailRuleResume.permissionAtom(environmentId));
  return (item: SettingsSearchItem) =>
    hidden(item) ||
    (!bank && item.id === "kin-bank-senders") ||
    (!bills && item.id === "kin-bill-senders") ||
    (!rules && item.id === "kin-mail-rules");
}

export function kinSettingsNavGroups(
  groups: SettingsNavGroups,
  { overKin, kinOnly }: { readonly overKin: boolean; readonly kinOnly: boolean },
): SettingsNavGroups {
  if (!overKin && !kinOnly) return groups;
  const hidden = (path: string) =>
    KIN_CODING_SETTINGS.has(path) || path === "/settings/scheduled-tasks";
  return groups
    .map((group) => ({ ...group, paths: group.paths.filter((path) => !hidden(path)) }))
    .filter((group) => group.paths.length > 0);
}
