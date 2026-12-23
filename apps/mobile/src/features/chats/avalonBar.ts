import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { engineIcon } from "./engine/engineIcon";
import { avalonPhoneSpaceId, type AvalonPhoneDockIcons } from "./avalonPhoneDock";

/** A dock tab's symbol: Chats, Files and Waiting keep theirs, and each Space has its own. */
export function avalonPhoneDockSymbol(tab: string, icons?: AvalonPhoneDockIcons): AppSymbolName {
  if (avalonPhoneSpaceId(tab) !== null) return engineIcon(icons?.[tab]);
  if (tab === "files") return "folder";
  if (tab === "waiting") return "exclamationmark.shield";
  return "text.bubble";
}

/** Only shown tabs carry a badge, so a count never reaches a place this dock doesn't hold. */
export function avalonDockShownBadges<Tab extends string>(
  tabs: readonly Tab[],
  badges: Partial<Readonly<Record<string, string>>> | undefined,
): ReadonlyMap<Tab, string> {
  return new Map(
    tabs.flatMap((tab) => {
      const badge = badges?.[tab];
      return badge === undefined || badge === "" ? [] : [[tab, badge] as const];
    }),
  );
}
