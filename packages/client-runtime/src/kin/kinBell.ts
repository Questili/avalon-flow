import { kinWhenFormat, type KinBellItem } from "@t3tools/contracts";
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

const timeFormat = kinWhenFormat("time");

/** The hour for today's, else the day. */
export const kinBellTime = (iso: string, now: Date = kinNow()) => {
  const day = kinDayLabel(iso, now);
  return day === "Today" ? timeFormat.format(Date.parse(iso)) : day;
};

/** Newest first, today's apart from the rest; a part with nothing in it is left out. */
export function kinBellParts(items: ReadonlyArray<KinBellItem>, now: Date = kinNow()) {
  const today = items.filter((item) => kinDayLabel(item.at, now) === "Today");
  const earlier = items.filter((item) => !today.includes(item));
  return [
    { id: "today", title: KIN_BELL.today, items: today },
    { id: "earlier", title: KIN_BELL.earlier, items: earlier },
  ].filter((part) => part.items.length > 0);
}
