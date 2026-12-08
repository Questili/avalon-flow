import {
  formatKinMoney,
  kinSpaceFits,
  kinSpaceLayoutsFor,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceContainer,
  type KinSpaceField,
  type KinSpaceInput,
  type KinSpaceLayout,
  type KinSpaceList,
  type KinSpaceValue,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { msg } from "gt-i18n";

import { subscribe } from "../rpc/index.ts";
import { resubscribeWhenKinReturns, retryWhileKinUnavailable } from "./kinStreams.ts";

/**
 * A space on a client: the host sends the definition with, per list, the fields offered and the
 * rows the reader may read; blocks are drawn with the pure helpers in contracts, the same ones the
 * host's agent tools use. Changing the definition edits a copy here and sends the whole of it back.
 */

export const KIN_SPACE_LABEL = "kin:space";

/** The space as the host keeps it current for this viewer (`kin.spaces.subscribe`). */
export const kinSpaceLiveStream = (input: KinSpaceInput) =>
  Stream.suspend(() =>
    resubscribeWhenKinReturns(
      retryWhileKinUnavailable(subscribe("kin.spaces.subscribe", input)),
      Stream.empty,
      Stream.empty,
    ),
  );

export const KIN_SPACE_COPY = {
  loadFailed: msg("Couldn't load this space"),
  gone: msg("This space isn't here any more"),
  goneDetail: msg("Open another from the sidebar."),
  name: msg("Name"),
  cancel: msg("Cancel"),
  close: msg("Close"),
  remove: msg("Remove"),
  removed: msg("Removed"),
  restored: msg("Brought back"),
  none: msg("None"),
  nothing: msg("Nothing here"),
  showAs: msg("Show as"),
  rows: msg("List"),
  table: msg("Table"),
  board: msg("Board"),
  calendar: msg("Calendar"),
  figure: msg("Number"),
  count: msg("Count"),
  undoLayout: msg("Undo last layout change"),
  reset: msg("Back to the starter layout"),
  backToStarter: msg("Back to the starter layout"),
  yours: msg("Your layout"),
  starter: msg("Starter layout"),
  askAgent: msg(
    "Ask your agent to change anything else about how this looks. Only you see your layout.",
  ),
  changed: msg("Layout changed. Only you see it."),
  undone: msg("Layout put back"),
  notYours: msg("This shows data you can't see, so it stays empty."),
  noAccessTitle: msg("This space isn't open to you"),
  noAccessDetail: msg("Ask the owner or a co-owner to switch Clients on for you."),
  dragHint: msg("Drag a card to another column, or press Shift and an arrow key, to move it."),
  privateMark: msg("Private"),
  more: msg("More rows are left out here. Narrow the list to see them."),
  notHere: msg("Update Avalon Flow to see this part."),
  notOpen: msg("This one isn't in this space."),
} as const;

/** The lists' fields and rows the host sent, by list. */
export const kinSpaceListView = (view: KinSpaceView, list: KinSpaceList) =>
  view.lists.find((one) => one.list === list) ?? { list, fields: [], rows: [], more: 0 };

/** An amount in minor units of a currency, or a plain number, as the reader's language writes it. */
export function kinSpaceAmount(amount: number, currency: string | null, locale: string) {
  if (currency === null)
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount);
  return formatKinMoney(amount, currency, { cents: "some" });
}

/** A value as the reader reads it: a person or a choice by name, a day, an amount, a link's title. */
export function kinSpaceValueText(
  view: Pick<KinSpaceView, "people">,
  field: KinSpaceField | undefined,
  value: KinSpaceValue | undefined,
  format: { readonly day: (iso: string) => string; readonly locale: string },
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return kinSpaceAmount(value, null, format.locale);
  if (typeof value === "object")
    return "title" in value
      ? value.title
      : kinSpaceAmount(value.minor, value.currency, format.locale);
  if (field?.kind === "person") return view.people.find((one) => one.id === value)?.name ?? value;
  if (field?.kind === "choice")
    return field.options?.find((option) => option.id === value)?.name ?? value;
  if (field?.kind === "date") return format.day(value);
  return value;
}

const mapBlocks = (
  body: KinSpaceBody,
  change: (block: KinSpaceBlock) => KinSpaceBlock,
): KinSpaceBody => {
  const walk = (block: KinSpaceBlock): KinSpaceBlock => {
    const changed = change(block);
    return changed.type === "container"
      ? { ...changed, blocks: changed.blocks.map(walk) }
      : changed;
  };
  return { ...body, pages: body.pages.map((page) => ({ ...page, blocks: page.blocks.map(walk) })) };
};

/** The shapes a data block may turn into with the fields its list offers; it keeps its source. */
export type KinSpaceMorph = KinSpaceLayout | "figure";
export const kinSpaceMorphs = (
  fields: ReadonlyArray<KinSpaceField>,
): ReadonlyArray<KinSpaceMorph> => [
  ...kinSpaceLayoutsFor(fields).filter((layout) => layout !== "calendar"),
  "figure",
];

/**
 * A data block turned into another shape, keeping its source, and its grouping and total where
 * the new shape takes them. A board takes the first field that groups when it had none.
 */
export function kinSpaceMorph(
  body: KinSpaceBody,
  id: string,
  to: KinSpaceMorph,
  fields: ReadonlyArray<KinSpaceField>,
): KinSpaceBody {
  return mapBlocks(body, (block): KinSpaceBlock => {
    if (block.id !== id || (block.type !== "list" && block.type !== "figure")) return block;
    const outer = {
      id: block.id,
      ...(block.title === undefined ? {} : { title: block.title }),
      ...(block.column === undefined ? {} : { column: block.column }),
    };
    const total =
      block.type === "list" ? block.total : block.agg.op === "sum" ? block.agg.field : undefined;
    const groupBy = block.groupBy;
    if (to === "figure")
      return {
        ...outer,
        type: "figure",
        source: block.source,
        agg: total === undefined ? { op: "count" } : { op: "sum", field: total },
        ...(groupBy === undefined ? {} : { groupBy }),
      };
    const base = {
      ...outer,
      type: "list" as const,
      source: block.source,
      columns:
        block.type === "list"
          ? block.columns
          : [fields[0]?.name ?? "title", ...(total === undefined ? [] : [total])],
      ...(block.type === "list" && block.views !== undefined ? { views: block.views } : {}),
      ...(block.type === "list" && block.opens !== undefined ? { opens: block.opens } : {}),
      ...(total === undefined ? {} : { total }),
    };
    if (to === "board") {
      const group = groupBy ?? fields.find(kinSpaceFits.group)?.name;
      return group === undefined ? block : { ...base, layout: "board", groupBy: group };
    }
    if (to === "calendar") return block;
    return { ...base, layout: to, ...(groupBy === undefined ? {} : { groupBy }) };
  });
}

/** A block's title, or its id when it has none. */
export const kinSpaceBlockTitle = (block: KinSpaceBlock | KinSpaceContainer) =>
  block.title ?? block.id;
