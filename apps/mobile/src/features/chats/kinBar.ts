import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { engineIcon } from "./engine/engineIcon";
import { kinPhoneSpaceId, type KinPhoneDockIcons } from "./kinPhoneDock";

/** A dock tab's symbol: Chats, Files and Waiting keep theirs, and each Space has its own. */
export function kinPhoneDockSymbol(tab: string, icons?: KinPhoneDockIcons): AppSymbolName {
  if (kinPhoneSpaceId(tab) !== null) return engineIcon(icons?.[tab]);
  if (tab === "files") return "folder";
  if (tab === "waiting") return "exclamationmark.shield";
  return "text.bubble";
}

/** Only shown tabs carry a badge, so a count never reaches a place this dock doesn't hold. */
export function kinDockShownBadges<Tab extends string>(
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
