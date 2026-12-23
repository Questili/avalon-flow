import type { KinBellItem } from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { kinDayLabel } from "./kinChatFeed.ts";
import { kinNow } from "./kinNow.ts";

export const KIN_BELL = {
  title: msg("Notifications"),
  empty: msg("Nothing new"),
  today: msg("Today"),
  earlier: msg("Earlier"),
  failed: msg("Couldn't load"),
  unread: (count: string) => msg`Notifications, ${{ count }} unread`,
};

/** Newest first. Only when some are today's and some aren't does each part have a title. */
export function kinBellParts(items: ReadonlyArray<KinBellItem>, now: Date = kinNow()) {
  const today = items.filter((item) => kinDayLabel(item.at, now) === "Today");
  const earlier = items.filter((item) => !today.includes(item));
  const parts = [
    { id: "today", title: KIN_BELL.today, items: today },
    { id: "earlier", title: KIN_BELL.earlier, items: earlier },
  ].filter((part) => part.items.length > 0);
  return parts.length > 1 ? parts : parts.map((part) => ({ ...part, title: null }));
}
