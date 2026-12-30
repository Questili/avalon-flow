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
  confirmEditor: msg("Confirm change"),
  saveField: msg("Save"),
  fullView: msg("Full view"),
  teamLayout: msg("Team layout"),
  teamHint: msg(
    "Changes apply to everyone using the team layout. Personal layouts stay as they are.",
  ),
  personalHint: msg("You’re using a personal layout. Switch back to the team layout to change it."),
  teamSave: msg("Save for the team"),
  undoTeam: msg("Undo last team layout change"),
  editors: msg("Space editors"),
  editorHint: msg(
    "Editors can change this space for the team. They don’t get access to more records.",
  ),
  addEditor: msg("Make editor"),
  removeEditor: msg("Remove editor"),
  searchProspects: msg("Search prospects and deals"),
  prospectMatch: msg("Prospect"),
  dealMatch: msg("Deal"),
  noMatches: msg("No results"),
  loadFailed: msg("Couldn't load this space"),
  drawFailed: msg("Your layout couldn't be drawn"),
  drawFailedDetail: msg("Go back to the starter layout. Undo brings this one back."),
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
  showAs: msg("Show as"),
  rows: msg("List"),
  table: msg("Table"),
  board: msg("Board"),
  calendar: msg("Calendar"),
  figure: msg("Number"),
  count: msg("Count"),
  total: msg("Total"),
  undoLayout: msg("Undo last layout change"),
  reset: msg("Back to the starter layout"),
  clearLayout: msg("Clear this layout"),
  backToStarter: msg("Back to the starter layout"),
  yours: msg("Your layout"),
  starter: msg("Starter layout"),
  askAgent: msg(
    "Ask your agent to change anything else about how this looks. Only you see your layout.",
  ),
  changed: msg("Layout changed. Only you see it."),
  undone: msg("Layout put back"),
  notYours: msg("This shows data you can't see, so it stays empty."),
  dealsOff: msg("Deals is turned off for this company."),
  noAccessTitle: msg("This Space isn't open to you"),
  noAccessDetail: msg("An owner can open it to you."),
  askToOpen: msg({ context: "button, asks an owner to let this person open a Space" })`Ask`,
  askedToOpen: msg("Asked. It opens here once an owner says yes."),
  dragHint: msg("Drag a card to another column, or press Shift and an arrow key, to move it."),
  privateMark: msg("Private"),
  showMore: msg("Show more"),
  showAll: msg("Show all"),
  notHere: msg("Update Avalon Flow to see this part."),
  notOpen: msg("This one isn't in this space."),
  closedDeals: msg("Won and lost"),
  won: msg("Won"),
  lost: msg("Lost"),
  closedFailed: msg("Couldn't load the won and lost deals"),
  markedWon: msg("Marked won"),
  markedLost: msg("Marked lost"),
  reopened: msg("Reopened"),
  lookedAfterBy: msg("Looked after by"),
  everyone: msg("Everyone"),
  me: msg("Me"),
  someone: msg("Someone"),
  someoneElse: msg("Someone else"),
  clear: msg("Clear"),
  figuresFailed: msg("Couldn't load how deals are going"),
  concernsFailed: msg("Couldn't load what we hear"),
  narrowedNothing: msg("No deals to count for this choice. Clear it to see everyone's."),
  prospectsStart: msg("Track the people you hope to win and the deals you're working on."),
  loadMore: msg("Load more"),
  rowsFailed: msg("Couldn't load these rows."),
  addRow: msg("Add a row"),
  addRowSave: msg("Add row"),
  editRow: msg("Edit row"),
  doneEditing: msg("Done"),
  removeRow: msg("Remove row"),
  removeRowConfirm: msg("Remove this row? It's taken off this record for everyone."),
  rowChanged: msg("This row changed since you opened it. Reload to see the latest."),
  reload: msg("Reload"),
  required: msg("Required"),
  fillRequired: msg("Fill in every required field first."),
  actionInputs: msg("Fill these in, then review the change before it's saved."),
  continue: msg("Continue"),
  discuss: msg("Discuss"),
  discussFailed: msg("The discussion didn't open."),
  discussHint: msg("Talk this record over with your team in its own chat."),
  openRecord: msg("Open the record"),
  stepFailed: msg("These steps changed since you opened them. Reload the record to see them."),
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
