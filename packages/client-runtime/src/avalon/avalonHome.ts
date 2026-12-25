import type { AvalonBellItem, AvalonEngineWaitItem } from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { avalonSpaceWaitRows, type AvalonSpaceWaitRow } from "./engine/waits.ts";

export const AVALON_HOME = {
  title: msg({ context: "the page with what needs you and what is new" })`Home`,
  /** The same page on the phone, where a bell over Chats opens it. */
  bell: msg("Notifications"),
  needsYou: msg("Needs you"),
  news: msg("Updates"),
  empty: msg("Nothing needs you"),
  failed: msg("Couldn't load updates"),
  /** Over the ready-made Spaces, until the company has one. */
  start: msg("Choose your first Space"),
  startSays: msg(
    "A Space keeps one part of your company in one place. You can change it and add more later.",
  ),
};

/**
 * Home's rows for what waits in Spaces, and the news under them. A record that waits is there
 * once, in its waiting row, with the newest thing said of it.
 */
export function avalonHomeParts(
  waits: ReadonlyArray<AvalonEngineWaitItem>,
  open: ReadonlySet<string>,
  told: ReadonlyArray<AvalonBellItem>,
  /** How many wait in each Space, sent or not. */
  bySpace: Readonly<Record<string, number>>,
): {
  readonly waits: ReadonlyArray<AvalonSpaceWaitRow>;
  readonly news: ReadonlyArray<AvalonBellItem>;
} {
  const recordOf = (item: AvalonBellItem) => (item.to?._tag === "record" ? item.to.key : null);
  const rows = avalonSpaceWaitRows(waits, open, bySpace);
  // One folded away keeps its news below, but not that it is due: its fold says so.
  const waiting = new Set(waits.map((item) => item.recordId));
  const shown = new Set(rows.flatMap((row) => (row._tag === "wait" ? [row.item.recordId] : [])));
  return {
    waits: rows.map((row) => {
      if (row._tag !== "wait") return row;
      const said = told.find((item) => recordOf(item) === row.item.recordId)?.said;
      return said === undefined ? row : { ...row, item: { ...row.item, say: said } };
    }),
    news: told.filter((item) => {
      const record = recordOf(item);
      return (
        record === null || (!shown.has(record) && (item.said !== undefined || !waiting.has(record)))
      );
    }),
  };
}
