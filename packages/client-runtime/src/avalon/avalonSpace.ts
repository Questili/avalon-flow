import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import {
  AVALON_SPACE_COMMANDS,
  AVALON_SPACE_RECORD_SLOTS,
  avalonSpaceIsRecordSlot,
  AVALON_SPACE_NATIVE_SLOTS,
  avalonSpaceIsCommand,
  avalonSpaceIsNativeSlot,
  avalonSpaceIsBuiltin,
  type AvalonSpaceBlock,
  type AvalonSpaceContainer,
} from "@t3tools/contracts/avalonSpace";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { mSource, msg, type M } from "gt-i18n";

export const AVALON_SPACE_COPY = {
  search: msg("Search"),
  loading: msg("Loading…"),
  editors: msg("Space editors"),
  noMatches: msg("No results"),
  loadFailed: msg("Couldn't load this space"),
  gone: msg("This space isn't here any more"),
  goneDetail: msg("Open another one, or ask an owner for access."),
  cancel: msg("Cancel"),
  close: msg("Close"),
  remove: msg("Remove"),
  moreActions: msg("More actions"),
  removed: msg("Removed"),
  restored: msg("Brought back"),
  none: msg("None"),
  empty: msg("Empty"),
  nothing: msg("Nothing here"),
  rows: msg("List"),
  table: msg("Table"),
  board: msg("Board"),
  calendar: msg("Calendar"),
  figure: msg("Number"),
  count: msg("Count"),
  total: msg("Total"),
  reset: msg("Back to the starter layout"),
  yours: msg("Your layout"),
  starter: msg("Starter layout"),
  askAgent: msg(
    "Ask your agent to change anything else about how this looks. Only you see your layout.",
  ),
  changed: msg("Layout changed. Only you see it."),
  undone: msg("Layout put back"),
  noAccessTitle: msg("This Space isn't open to you"),
  noAccessDetail: msg("An owner can open it to you."),
  askToOpen: msg({ context: "button, asks an owner to let this person open a Space" })`Ask`,
  // The host answers the same whether it asked an owner, one said no before, or there is no such
  // Space, so this may claim none of them.
  askedToOpen: msg(
    "Got it. Only an owner can open this to you. If it stays closed, message one of them.",
  ),
  dragHint: msg("Drag a card to another column, or press Shift and an arrow key, to move it."),
  showMore: msg("Show more"),
  showAll: msg("Show all"),
  notHere: msg("Update Avalon Flow to see this part."),
  won: msg("Won"),
  lost: msg("Lost"),
  reopened: msg("Reopened"),
  everyone: msg("Everyone"),
  me: msg("Me"),
  someone: msg("Someone"),
  someoneElse: msg("Someone else"),
  clear: msg("Clear"),
  loadMore: msg("Load more"),
  addRow: msg("Add a row"),
  editRow: msg("Edit row"),
  removeRow: msg("Remove row"),
  reload: msg("Reload"),
  required: msg("Required"),
  continue: msg("Continue"),
  openRecord: msg("Open the record"),
} as const;

/** A company-zoned calendar day for a Space cell, omitting the current year. */
export function avalonSpaceDay(
  iso: string,
  options: {
    readonly zone?: string | null;
    readonly locale?: string;
    readonly now: number;
  },
): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const zone = options.zone ?? undefined;
  const dayZone = isCalendarDay(iso) ? "UTC" : zone;
  const sameYear =
    formatAvalonWhen(ms, "year", { zone: dayZone }) ===
    formatAvalonWhen(options.now, "year", { zone });
  return formatAvalonWhen(ms, sameYear ? "date" : "dateYear", {
    zone: dayZone,
    locale: options.locale,
  });
}

/** An amount in minor units of a currency, or a plain number, as the reader's language writes it. */
export function avalonSpaceAmount(
  amount: number,
  currency: string | null,
  locale: string,
  cents: "always" | "some" = "some",
) {
  if (currency === null)
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount);
  return formatAvalonMoney(amount, currency, { cents, locale });
}

/** Older saved layouts can omit a title. Never display the internal part key in its place. */
export function avalonSpaceBlockTitle(
  block: AvalonSpaceBlock | AvalonSpaceContainer,
  m: M = mSource,
) {
  if (block.type === "slot" && avalonSpaceIsCommand(block.slot))
    return AVALON_SPACE_COMMANDS[block.slot];
  if (block.type === "slot" && avalonSpaceIsRecordSlot(block.slot))
    return AVALON_SPACE_RECORD_SLOTS[block.slot];
  if (block.title?.trim()) return block.title;
  if (block.type === "actions") return block.items.map((item) => item.label).join(" / ");
  if (block.type === "container")
    return block.blocks.every((child) => child.type === "figure")
      ? m(msg("Summary"))
      : m(msg("Section"));
  if (block.type === "slot")
    return avalonSpaceIsNativeSlot(block.slot)
      ? AVALON_SPACE_NATIVE_SLOTS[block.slot]
      : m(msg("Deals"));
  if (block.type === "record") return m(msg("Details"));
  if (block.type === "figure" || block.type === "chart")
    return block.agg.op === "sum" ? m(msg("Total")) : m(msg("Count"));
  const { list } = block.source;
  return avalonSpaceIsBuiltin(list)
    ? {
        work: m(msg("Tasks")),
        projects: m(msg("Projects")),
        clients: m(msg("Clients")),
        deals: m(msg("Deals")),
        invoices: m(msg("Invoices")),
      }[list]
    : m(msg("Entries"));
}
