import {
  avalonSpaceBlocks,
  avalonSpaceVisibleBlocks,
  AVALON_SPACE_HOME_SLOTS,
  AVALON_SPACE_LAYOUTS,
  AVALON_SPACE_MONEY_OWNER_PARTS,
  avalonSpaceFits,
  avalonSpaceHomeDefaults,
  avalonSpaceLayoutsFor,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceFigure,
  type AvalonSpaceLayout,
  type AvalonSpaceListBlock,
  type AvalonSpacePage,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import type { AvalonMoneyBlock } from "./avalonMoney.ts";

export { avalonSpaceFocusFor, avalonSpaceRowColumns } from "@t3tools/contracts";

export function avalonSpaceCell(
  name: string,
  field: AvalonSpaceField | undefined,
  row: AvalonSpaceRow,
  text: (field: AvalonSpaceField | undefined, value: AvalonSpaceValue | undefined) => string | null,
) {
  return field?.attachment
    ? (row.files?.[field.name]?.join(", ") ?? null)
    : text(field, row.values[name]);
}

/** On a phone, adjacent totals share a strip even when saved as individual blocks. */
export function avalonSpaceCompactFigures(
  blocks: readonly AvalonSpaceBlock[],
): readonly AvalonSpaceBlock[] {
  const parts: AvalonSpaceBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const first = blocks[i]!;
    if (first.type !== "figure" || first.groupBy || first.hidden) {
      parts.push(first);
      continue;
    }
    const strip = [first];
    while (strip.length < 4) {
      const next = blocks[i + 1];
      if (next?.type !== "figure" || next.hidden || next.groupBy || next.column !== first.column)
        break;
      strip.push(next);
      i++;
    }
    parts.push(
      strip.length === 1
        ? first
        : {
            type: "container",
            id: "strip:" + first.id,
            column: first.column,
            direction: "row",
            blocks: strip,
          },
    );
  }
  return parts;
}

/** A page owns its tools. Blocks describe the records, never additional search fields or toolbars. */
export function avalonSpacePageControls(
  blocks: readonly AvalonSpaceBlock[],
  sources: AvalonSpaceView["lists"],
) {
  const visible = avalonSpaceVisibleBlocks(blocks);
  const lists = visible.filter(
    (block): block is AvalonSpaceListBlock =>
      block.type === "list" && sources.some((one) => one.list === block.source.list),
  );
  const slots = new Set(visible.flatMap((block) => (block.type === "slot" ? [block.slot] : [])));
  const dealFilters = slots.has("dealFilters");
  const nativeSearch: "work" | "clients" | "projects" | undefined = slots.has("taskQueue")
    ? "work"
    : slots.has("clientDirectory")
      ? "clients"
      : slots.has("projectList")
        ? "projects"
        : undefined;
  const single = !nativeSearch && lists.length === 1 ? lists[0] : undefined;
  const mine = new Set(
    lists.flatMap(({ source: { list } }) => {
      if (dealFilters && (list === "clients" || list === "deals")) return [];
      const fields = sources.find((one) => one.list === list)?.fields;
      return fields?.some((field) => field.name === "owner" && field.kind === "person")
        ? [list]
        : [];
    }),
  );
  const figures = visible.filter(
    (one): one is AvalonSpaceFigure =>
      one.type === "figure" && sources.some((source) => source.list === one.source.list),
  );
  return {
    lists,
    single,
    mine,
    figures,
    slots,
    dealFilters,
    nativeSearch,
    search: dealFilters ? undefined : (lists[0]?.source.list ?? nativeSearch),
  };
}

export type AvalonSpaceForm = "new" | "invoice" | "expense";

/** A link can ask for a form or a narrowed list that the composed layout no longer includes. */
export function avalonComposedIntent(
  view: Pick<AvalonSpaceView, "space" | "body">,
  slots: ReturnType<typeof avalonSpacePageControls>["slots"],
  asked?: AvalonSpaceForm,
) {
  if (!view.body.composed) return null;
  const domain = avalonSpaceHomeDefaults(view.space, view.body).kind;
  const fits = asked === "new" ? domain === "tasks" : domain === "money";
  return {
    form: asked !== undefined && fits ? asked : null,
    narrows:
      domain === "tasks" && !slots.has("taskQueue")
        ? ("tasks" as const)
        : domain === "projects" && !slots.has("projectList")
          ? ("projects" as const)
          : null,
  };
}

/** A table earns its columns from four up; fewer read better as rows. */
export const avalonSpaceTableFits = (block: AvalonSpaceListBlock): boolean =>
  block.columns.length >= 4;

/** How a list is drawn: as its layout says, except a table too narrow for one, drawn as rows. */
export const avalonSpaceDrawnLayout = (block: AvalonSpaceListBlock): AvalonSpaceLayout =>
  block.layout === "table" && !avalonSpaceTableFits(block) ? "rows" : block.layout;

/**
 * The date a calendar files records under: its own `dateField`, else the first date it shows, else
 * the list's due or first date, as "Show as" picks one.
 */
export function avalonSpaceCalendarField(
  block: AvalonSpaceListBlock,
  fields: ReadonlyArray<AvalonSpaceField>,
): AvalonSpaceField | undefined {
  const dated = (name: string | undefined) =>
    fields.find((one) => one.name === name && avalonSpaceFits.date(one));
  return (
    (block.layout === "calendar" ? dated(block.dateField) : undefined) ??
    block.columns.map(dated).find((one) => one !== undefined) ??
    dated("due") ??
    fields.find(avalonSpaceFits.date)
  );
}

/**
 * The ways a reader may look at a list for now, its saved one always among them: the block's
 * `views`, else every layout its fields fit, less those it can't draw. Picking one writes nothing.
 */
export function avalonSpaceReaderViews(
  block: AvalonSpaceListBlock,
  fields: ReadonlyArray<AvalonSpaceField>,
): ReadonlyArray<AvalonSpaceLayout> {
  const saved = avalonSpaceDrawnLayout(block);
  const draws = (one: AvalonSpaceLayout) =>
    one === "table"
      ? avalonSpaceTableFits(block)
      : one === "board"
        ? fields.some(avalonSpaceFits.group)
        : one === "calendar"
          ? avalonSpaceCalendarField(block, fields) !== undefined
          : true;
  const offered = new Set((block.views ?? avalonSpaceLayoutsFor(fields)).filter(draws));
  offered.add(saved);
  return AVALON_SPACE_LAYOUTS.filter((one) => offered.has(one));
}

/** A reader's local view choice, held over one saved layout until that saved layout changes. */
export interface AvalonSpacePickedView {
  readonly blockId: string;
  readonly view: AvalonSpaceLayout;
  readonly over: string;
}

/** Identifies the block's saved and drawn layout so any live layout change wins over a local pick. */
export const avalonSpaceSavedLayoutKey = (block: AvalonSpaceListBlock): string =>
  `${block.layout}:${avalonSpaceDrawnLayout(block)}`;

/** Whether a reader's local view choice still applies over the current saved block and valid views. */
export function avalonSpacePickedViewValid(
  picked: AvalonSpacePickedView | null,
  block: AvalonSpaceListBlock,
  views: ReadonlyArray<AvalonSpaceLayout>,
): picked is AvalonSpacePickedView {
  return (
    picked !== null &&
    picked.blockId === block.id &&
    picked.over === avalonSpaceSavedLayoutKey(block) &&
    views.includes(picked.view)
  );
}

/** The layout drawn now: the reader's valid local pick, else the saved layout. */
export function avalonSpaceShownLayout(
  picked: AvalonSpacePickedView | null,
  block: AvalonSpaceListBlock,
  views: ReadonlyArray<AvalonSpaceLayout>,
): AvalonSpaceLayout {
  return avalonSpacePickedViewValid(picked, block, views)
    ? picked.view
    : avalonSpaceDrawnLayout(block);
}

/** The page holding a block id, including inside nested or hidden containers. */
export function avalonSpacePageOf(
  body: AvalonSpaceBody,
  blockId: string,
): AvalonSpacePage | undefined {
  return body.pages.find((page) =>
    avalonSpaceBlocks({ ...body, pages: [page] }).some((block) => block.id === blockId),
  );
}

/**
 * Whether a figure acts as a filter button: ungrouped, not on a record page, carrying at least one
 * `where` condition, and paired with a visible list block for the same list on its page.
 */
export function avalonSpaceFigureCanFocus(
  body: AvalonSpaceBody,
  figure: AvalonSpaceFigure,
  param: string | undefined,
): boolean {
  if (figure.hidden === true || figure.groupBy !== undefined || param !== undefined) return false;
  if ((figure.source.where?.length ?? 0) === 0) return false;
  const page = avalonSpacePageOf(body, figure.id);
  if (page === undefined) return false;
  return avalonSpaceVisibleBlocks(page.blocks).some(
    (part) => part.type === "list" && part.source.list === figure.source.list,
  );
}

const MONEY_SLOT_PART: ReadonlyMap<string, AvalonMoneyBlock | null> = new Map(
  AVALON_SPACE_HOME_SLOTS.money.map(({ slot, part }) => [slot, part]),
);

/** The Money home part a native slot renders, `null` for `moneyActions`, or `undefined` otherwise. */
export const avalonSpaceMoneySlotPart = (slot: string): AvalonMoneyBlock | null | undefined =>
  MONEY_SLOT_PART.get(slot);

/** Visible Money slots this viewer may subscribe to, mapped from block id to part (`null` for actions). */
export function avalonSpaceMoneyParts(
  blocks: readonly AvalonSpaceBlock[],
  ownerLevel: boolean | undefined,
): Map<string, AvalonMoneyBlock | null> {
  const slots = new Map<string, AvalonMoneyBlock | null>();
  for (const block of avalonSpaceVisibleBlocks(blocks)) {
    if (block.type !== "slot") continue;
    const part = MONEY_SLOT_PART.get(block.slot);
    if (part === undefined) continue;
    if (ownerLevel === false && AVALON_SPACE_MONEY_OWNER_PARTS.some((id) => id === part)) continue;
    slots.set(block.id, part);
  }
  return slots;
}

/** Money slots that show Money's own rows; the actions and a bank setup placed until read don't. */
const MONEY_ROW_SLOTS: ReadonlySet<string> = new Set(
  AVALON_SPACE_HOME_SLOTS.money.flatMap((spec) =>
    spec.part === null || "when" in spec ? [] : [spec.slot],
  ),
);

/**
 * Whether a page's Money slots earn Money's search: one this viewer sees shows Money's rows. A
 * page of set-up actions alone has nothing that search would find on it.
 */
export function avalonSpaceMoneySearches(
  blocks: readonly AvalonSpaceBlock[],
  ownerLevel: boolean | undefined,
): boolean {
  const parts = avalonSpaceMoneyParts(blocks, ownerLevel);
  return avalonSpaceVisibleBlocks(blocks).some(
    (block) => block.type === "slot" && parts.has(block.id) && MONEY_ROW_SLOTS.has(block.slot),
  );
}

/** Whether a view's block summary still matches a fetched page's snapshot and total count. */
export function avalonSpaceSummaryMatchesPage(input: {
  readonly summaryCount: number | undefined;
  readonly viewSeq: number | undefined;
  readonly viewStamp: string | undefined;
  readonly pageTotal: number | null;
  readonly pageSeq: number | undefined;
  readonly pageStamp: string | undefined;
}): boolean {
  if (
    input.viewSeq !== undefined &&
    input.pageSeq !== undefined &&
    input.pageSeq !== input.viewSeq
  ) {
    return false;
  }
  if (
    input.viewStamp !== undefined &&
    input.pageStamp !== undefined &&
    input.pageStamp !== input.viewStamp
  ) {
    return false;
  }
  if (
    input.summaryCount !== undefined &&
    input.pageTotal !== null &&
    input.pageTotal !== input.summaryCount
  ) {
    return false;
  }
  return true;
}
