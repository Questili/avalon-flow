import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import type { AvalonWaitingItem } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import { msg } from "gt-i18n";

import { avalonSpaceWaitRows, type AvalonSpaceWaitRow } from "./engine/waits.ts";

export const AVALON_HOME = {
  title: msg("Notifications"),
  needsYou: msg("Needs you"),
  news: msg("Updates"),
  empty: msg("Nothing needs you"),
  noNews: msg("No updates yet"),
  all: msg({ context: "filter: everything on the page" })`All`,
  filter: msg("Show"),
  failed: msg("Couldn't load updates"),
  failedNeeds: msg("Couldn't load what needs you"),
  /** On a row that isn't answered where it stands. */
  open: msg({ context: "verb, opens a question or card to read it whole and answer it" })`Open`,
  /** Over the ready-made Spaces, until there is one. */
  start: msg("Choose your first Space"),
  startSays: msg(
    "A Space is a place for one thing you keep track of. You can change it and add more later.",
  ),
};

/** What a person asked Home to show. What waits on others is under All alone. */
export type AvalonHomeFilter = "all" | "needsYou" | "news";
export const AVALON_HOME_FILTERS = [
  { id: "all", label: AVALON_HOME.all },
  { id: "needsYou", label: AVALON_HOME.needsYou },
  { id: "news", label: AVALON_HOME.news },
] as const satisfies ReadonlyArray<{ readonly id: AvalonHomeFilter; readonly label: unknown }>;

export type AvalonNoticeKind =
  | "approval"
  | "decision"
  | "question"
  | "bill"
  | "mail"
  | "reminder"
  | "mention"
  | "done"
  | "chat"
  | "person"
  | "file"
  | "account"
  | "space";

/** Each kind's word, read out where the icon is seen. */
export const AVALON_NOTICE_KINDS = {
  approval: msg("Approval"),
  decision: msg("Decision"),
  question: msg("Question"),
  bill: msg({ context: "an invoice or receipt to pay or record" })`Bill`,
  mail: msg("Mail"),
  reminder: msg("Reminder"),
  mention: msg({ context: "someone named you" })`Mention`,
  done: msg({ context: "a piece of work is finished" })`Done`,
  chat: msg("Chat"),
  person: msg("Person"),
  file: msg("File"),
  account: msg({ context: "news about sign-in, devices or settings" })`Account`,
  space: msg("Space update"),
} as const satisfies Record<AvalonNoticeKind, unknown>;

/** What sort of news this is: as the host says, else by what it opens, as an older host's is. */
export function avalonNewsKind(item: Pick<AvalonBellItem, "kind" | "to">): AvalonNoticeKind {
  if (item.kind === "mention" || item.kind === "reminder" || item.kind === "done") return item.kind;
  switch (item.to?._tag) {
    case "chat":
    case "person":
    case "file":
      return item.to._tag;
    case "settings":
    case "device":
      return "account";
    default:
      return "space";
  }
}

export function avalonWaitingKind(
  item: Pick<AvalonWaitingItem, "reason" | "card">,
): AvalonNoticeKind {
  if (item.card !== undefined) return "mail";
  return item.reason === "suggestion" ? "decision" : item.reason;
}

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
