import {
  formatAvalonMoney,
  isCalendarDay,
  AVALON_SPACE_COMMANDS,
  AVALON_SPACE_RECORD_SLOTS,
  avalonSpaceIsRecordSlot,
  AVALON_SPACE_NATIVE_SLOTS,
  avalonSpaceIsCommand,
  avalonSpaceIsNativeSlot,
  formatAvalonWhen,
  avalonSpaceBlocks,
  avalonSpaceIsBuiltin,
  avalonSpaceRegisterId,
  avalonSpaceFits,
  avalonSpaceLayoutsFor,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceContainer,
  type AvalonSpaceOp,
  type AvalonSpaceField,
  type AvalonSpaceInput,
  type AvalonSpaceLayout,
  type AvalonSpaceList,
  type AvalonSpaceListResult,
  type AvalonRecordKey,
  type AvalonSpaceValue,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { mSource, msg, type M } from "gt-i18n";

import { subscribe } from "../rpc/index.ts";
import { resubscribeWhenAvalonReturns, retryWhileAvalonUnavailable } from "./avalonStreams.ts";

/**
 * A space on a client: the host sends the definition with, per list, the fields offered and the
 * rows the reader may read; blocks are drawn with the pure helpers in contracts, the same ones the
 * host's agent tools use. A screen changes the definition with the same small ops an agent sends.
 */

export const AVALON_SPACE_LABEL = "avalon:space";

/** The space as the host keeps it current for this viewer (`avalon.spaces.subscribe`). */
export const avalonSpaceLiveStream = (input: AvalonSpaceInput) =>
  Stream.suspend(() =>
    resubscribeWhenAvalonReturns(
      retryWhileAvalonUnavailable(subscribe("avalon.spaces.subscribe", input)),
      Stream.empty,
      Stream.empty,
    ),
  );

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
  dragHint: msg("Drag a card to another column, or press Shift and an arrow key, to move it."),
  privateMark: msg("Private"),
  showMore: msg("Show more"),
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

/**
 * What an empty list says in place of Nothing here: Prospects' pipeline, while nothing narrows
 * it, says what the space is for, so a new company knows what to add first.
 */
export const avalonSpaceEmptyLine = (space: string, block: string, narrowed: boolean) =>
  space === "prospects" && block === "pipeline" && !narrowed
    ? AVALON_SPACE_COPY.prospectsStart
    : AVALON_SPACE_COPY.nothing;

/**
 * Whether prospects have a home of their own for this viewer: their Prospects space is in their
 * dock. Without the host's list (still loading, or a host without spaces) they don't.
 */
export const avalonProspectsHome = (
  spaces: ReadonlyArray<{ readonly id: string; readonly dock: boolean }> | null,
) => spaces?.some((space) => space.id === "prospects" && space.dock) === true;

/** The lists' fields and rows the host sent, by list. */
export const avalonSpaceListView = (view: AvalonSpaceView, list: AvalonSpaceList) =>
  view.lists.find((one) => one.list === list) ?? { list, fields: [], rows: [], more: 0 };

/** Each space owns its own field names and writer, even on the same underlying record. */
export function avalonRecordFieldPages(
  spaces: typeof AvalonSpaceListResult.Type.spaces,
  list: AvalonSpaceList,
) {
  return spaces.flatMap((space) => {
    const page = space.fieldPages?.find((one) => one.list === list);
    return !space.archived && page ? [{ space: space.id, name: space.name, page: page.page }] : [];
  });
}

/** The opened record can be outside the first page. Never substitute a row from another list. */
export function avalonRecordFields(
  view: AvalonSpaceView,
  list: AvalonSpaceList,
  key: AvalonRecordKey,
  mayChange: boolean,
) {
  if (view.team?.archived) return null;
  const source = avalonSpaceListView(view, list);
  const row =
    view.opened?.find((one) => one.list === list && one.row.key === key)?.row ??
    source.rows.find((one) => one.key === key);
  if (!row) return null;
  const fields = source.fields.filter((field) => field.name.startsWith("xSpace"));
  if (!fields.length) return null;
  return {
    fields,
    row: mayChange ? row : { ...row, can: { ...row.can, edit: false } },
  };
}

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
export function avalonSpaceAmount(amount: number, currency: string | null, locale: string) {
  if (currency === null)
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount);
  return formatAvalonMoney(amount, currency, { cents: "some" });
}

/** A value as the reader reads it: a person or a choice by name, a day, an amount, a link's title. */
export function avalonSpaceValueText(
  view: Pick<AvalonSpaceView, "people">,
  field: AvalonSpaceField | undefined,
  value: AvalonSpaceValue | undefined,
  format: { readonly day: (iso: string) => string; readonly locale: string },
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return avalonSpaceAmount(value, null, format.locale);
  if (typeof value === "object")
    return "title" in value
      ? value.title
      : avalonSpaceAmount(value.minor, value.currency, format.locale);
  if (field?.kind === "person") return view.people.find((one) => one.id === value)?.name ?? value;
  if (field?.kind === "choice")
    return field.options?.find((option) => option.id === value)?.name ?? value;
  if (field?.kind === "date") return format.day(value);
  return value;
}

/** The shapes a data block may turn into with the fields its list offers; it keeps its source. */
export type AvalonSpaceMorph = AvalonSpaceLayout | "figure";
export const avalonSpaceMorphs = (
  fields: ReadonlyArray<AvalonSpaceField>,
): ReadonlyArray<AvalonSpaceMorph> => [...avalonSpaceLayoutsFor(fields), "figure"];

/**
 * The op that turns a data block into another shape, keeping its source, and its grouping and
 * total where the new shape takes them; null when it can't. A board takes the first field that
 * groups when it had none.
 */
export function avalonSpaceMorph(
  body: AvalonSpaceBody,
  id: string,
  to: AvalonSpaceMorph,
  fields: ReadonlyArray<AvalonSpaceField>,
): AvalonSpaceOp | null {
  const block = avalonSpaceBlocks(body).find((one) => one.id === id);
  if (block === undefined || (block.type !== "list" && block.type !== "figure")) return null;
  const total =
    block.type === "list" ? block.total : block.agg.op === "sum" ? block.agg.field : undefined;
  const groupBy = block.groupBy ?? null;
  if (to === "figure")
    return {
      op: "set",
      part: id,
      props: {
        type: "figure",
        agg: total === undefined ? { op: "count" } : { op: "sum", field: total },
        groupBy,
      },
    };
  const date =
    fields.find((field) => field.name === "due" && avalonSpaceFits.date(field)) ??
    fields.find(avalonSpaceFits.date);
  if (to === "calendar" && !date) return null;
  const group = to === "board" ? (groupBy ?? fields.find(avalonSpaceFits.group)?.name) : groupBy;
  if (group === undefined) return null;
  return {
    op: "set",
    part: id,
    props: {
      type: "list",
      layout: to,
      ...(to === "calendar" && date
        ? { dateField: date.name }
        : block.type === "list" && block.layout === "calendar"
          ? { dateField: null }
          : {}),
      groupBy: group,
      ...(block.type === "list"
        ? {}
        : {
            columns: [fields[0]?.name ?? "title", ...(total === undefined ? [] : [total])],
            ...(total === undefined ? {} : { total }),
          }),
    },
  };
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

/** Full view keeps the selected key. A deal already opens on its complete page. */
export function avalonSpaceFullRecord(
  view: Pick<AvalonSpaceView, "opened">,
  key: AvalonRecordKey | null,
) {
  if (!key) return null;
  const record = view.opened?.find((one) => one.row.key === key);
  if (!record || record.list === "deals") return null;
  if (!avalonSpaceIsBuiltin(record.list)) {
    const list = avalonSpaceRegisterId(record.list);
    return list === null ? null : { kind: "register" as const, list, key };
  }
  const kind = { work: "task", projects: "project", invoices: "entry", clients: "client" } as const;
  return { kind: kind[record.list], key };
}
