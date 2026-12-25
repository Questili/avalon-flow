import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { engineIcon } from "./engine/engineIcon";
import { isAvalonPhonePin, type AvalonPhoneDockIcons } from "./avalonPhoneDock";

/** A dock tab's symbol: Chats, Files and the list of Spaces keep theirs, and each Space has its own. */
export function avalonPhoneDockSymbol(tab: string, icons?: AvalonPhoneDockIcons): AppSymbolName {
  if (isAvalonPhonePin(tab)) return engineIcon(icons?.[tab]);
  if (tab === "start") return "house";
  if (tab === "files") return "folder";
  return "text.bubble";
}

/** Only shown tabs carry a badge, an empty one for a dot, so a count never reaches a place this dock doesn't hold. */
export function avalonDockShownBadges<Tab extends string>(
  tabs: readonly Tab[],
  badges: Partial<Readonly<Record<string, string>>> | undefined,
): ReadonlyMap<Tab, string> {
  return new Map(
    tabs.flatMap((tab) => {
      const badge = badges?.[tab];
      return badge === undefined ? [] : [[tab, badge] as const];
    }),
  );
}
