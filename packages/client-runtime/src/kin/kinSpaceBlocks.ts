import {
  kinSpaceBlocks,
  kinSpaceVisibleBlocks,
  KIN_SPACE_HOME_SLOTS,
  KIN_SPACE_LAYOUTS,
  KIN_SPACE_MONEY_OWNER_PARTS,
  kinSpaceFits,
  kinSpaceHomeDefaults,
  kinSpaceLayoutsFor,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceField,
  type KinSpaceFigure,
  type KinSpaceLayout,
  type KinSpaceListBlock,
  type KinSpacePage,
  type KinSpaceView,
} from "@t3tools/contracts";
import type { KinMoneyBlock } from "./kinMoney.ts";

export { kinSpaceFocusFor } from "@t3tools/contracts";

/** On a phone, adjacent totals share a strip even when saved as individual blocks. */
export function kinSpaceCompactFigures(blocks: readonly KinSpaceBlock[]): readonly KinSpaceBlock[] {
  const parts: KinSpaceBlock[] = [];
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
export function kinSpacePageControls(
  blocks: readonly KinSpaceBlock[],
  sources: KinSpaceView["lists"],
) {
  const visible = kinSpaceVisibleBlocks(blocks);
  const lists = visible.filter(
    (block): block is KinSpaceListBlock =>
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
    (one): one is KinSpaceFigure =>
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

export type KinSpaceForm = "new" | "invoice" | "expense";

/** A link can ask for a form or a narrowed list that the composed layout no longer includes. */
export function kinComposedIntent(
  view: Pick<KinSpaceView, "space" | "body">,
  slots: ReturnType<typeof kinSpacePageControls>["slots"],
  asked?: KinSpaceForm,
) {
  if (!view.body.composed) return null;
  const domain = kinSpaceHomeDefaults(view.space, view.body).kind;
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

/**
 * The column a Space row is named by, and the chosen columns after it in their order. A list with
 * a title is named by it wherever the layout puts it, or if it leaves it out: a date or a person
 * chosen first then leads the rest instead of standing in for the name.
 */
export function kinSpaceRowColumns(
  block: Pick<KinSpaceListBlock, "columns">,
  fields: ReadonlyArray<Pick<KinSpaceField, "name">>,
) {
  const name = fields.some((field) => field.name === "title")
    ? "title"
    : (block.columns[0] ?? "title");
  return { name, rest: block.columns.filter((column) => column !== name) };
}

/** A table earns its columns from four up; fewer read better as rows. */
export const kinSpaceTableFits = (block: KinSpaceListBlock): boolean => block.columns.length >= 4;

/** How a list is drawn: as its layout says, except a table too narrow for one, drawn as rows. */
export const kinSpaceDrawnLayout = (block: KinSpaceListBlock): KinSpaceLayout =>
  block.layout === "table" && !kinSpaceTableFits(block) ? "rows" : block.layout;

/**
 * The date a calendar files records under: its own `dateField`, else the first date it shows, else
 * the list's due or first date, as "Show as" picks one.
 */
export function kinSpaceCalendarField(
  block: KinSpaceListBlock,
  fields: ReadonlyArray<KinSpaceField>,
): KinSpaceField | undefined {
  const dated = (name: string | undefined) =>
    fields.find((one) => one.name === name && kinSpaceFits.date(one));
  return (
    (block.layout === "calendar" ? dated(block.dateField) : undefined) ??
    block.columns.map(dated).find((one) => one !== undefined) ??
    dated("due") ??
    fields.find(kinSpaceFits.date)
  );
}

/**
 * The ways a reader may look at a list for now, its saved one always among them: the block's
 * `views`, else every layout its fields fit, less those it can't draw. Picking one writes nothing.
 */
export function kinSpaceReaderViews(
  block: KinSpaceListBlock,
  fields: ReadonlyArray<KinSpaceField>,
): ReadonlyArray<KinSpaceLayout> {
  const saved = kinSpaceDrawnLayout(block);
  const draws = (one: KinSpaceLayout) =>
    one === "table"
      ? kinSpaceTableFits(block)
      : one === "board"
        ? fields.some(kinSpaceFits.group)
        : one === "calendar"
          ? kinSpaceCalendarField(block, fields) !== undefined
          : true;
  const offered = new Set((block.views ?? kinSpaceLayoutsFor(fields)).filter(draws));
  offered.add(saved);
  return KIN_SPACE_LAYOUTS.filter((one) => offered.has(one));
}

/** A reader's local view choice, held over one saved layout until that saved layout changes. */
export interface KinSpacePickedView {
  readonly blockId: string;
  readonly view: KinSpaceLayout;
  readonly over: string;
}

/** Identifies the block's saved and drawn layout so any live layout change wins over a local pick. */
export const kinSpaceSavedLayoutKey = (block: KinSpaceListBlock): string =>
  `${block.layout}:${kinSpaceDrawnLayout(block)}`;

/** Whether a reader's local view choice still applies over the current saved block and valid views. */
export function kinSpacePickedViewValid(
  picked: KinSpacePickedView | null,
  block: KinSpaceListBlock,
  views: ReadonlyArray<KinSpaceLayout>,
): picked is KinSpacePickedView {
  return (
    picked !== null &&
    picked.blockId === block.id &&
    picked.over === kinSpaceSavedLayoutKey(block) &&
    views.includes(picked.view)
  );
}

/** The layout drawn now: the reader's valid local pick, else the saved layout. */
export function kinSpaceShownLayout(
  picked: KinSpacePickedView | null,
  block: KinSpaceListBlock,
  views: ReadonlyArray<KinSpaceLayout>,
): KinSpaceLayout {
  return kinSpacePickedViewValid(picked, block, views) ? picked.view : kinSpaceDrawnLayout(block);
}

/** The page holding a block id, including inside nested or hidden containers. */
export function kinSpacePageOf(body: KinSpaceBody, blockId: string): KinSpacePage | undefined {
  return body.pages.find((page) =>
    kinSpaceBlocks({ ...body, pages: [page] }).some((block) => block.id === blockId),
  );
}

/**
 * Whether a figure acts as a filter button: ungrouped, not on a record page, carrying at least one
 * `where` condition, and paired with a visible list block for the same list on its page.
 */
export function kinSpaceFigureCanFocus(
  body: KinSpaceBody,
  figure: KinSpaceFigure,
  param: string | undefined,
): boolean {
  if (figure.hidden === true || figure.groupBy !== undefined || param !== undefined) return false;
  if ((figure.source.where?.length ?? 0) === 0) return false;
  const page = kinSpacePageOf(body, figure.id);
  if (page === undefined) return false;
  return kinSpaceVisibleBlocks(page.blocks).some(
    (part) => part.type === "list" && part.source.list === figure.source.list,
  );
}

const MONEY_SLOT_PART: ReadonlyMap<string, KinMoneyBlock | null> = new Map(
  KIN_SPACE_HOME_SLOTS.money.map(({ slot, part }) => [slot, part]),
);

/** The Money home part a native slot renders, `null` for `moneyActions`, or `undefined` otherwise. */
export const kinSpaceMoneySlotPart = (slot: string): KinMoneyBlock | null | undefined =>
  MONEY_SLOT_PART.get(slot);

/** Visible Money slots this viewer may subscribe to, mapped from block id to part (`null` for actions). */
export function kinSpaceMoneyParts(
  blocks: readonly KinSpaceBlock[],
  ownerLevel: boolean | undefined,
): Map<string, KinMoneyBlock | null> {
  const slots = new Map<string, KinMoneyBlock | null>();
  for (const block of kinSpaceVisibleBlocks(blocks)) {
    if (block.type !== "slot") continue;
    const part = MONEY_SLOT_PART.get(block.slot);
    if (part === undefined) continue;
    if (ownerLevel === false && KIN_SPACE_MONEY_OWNER_PARTS.some((id) => id === part)) continue;
    slots.set(block.id, part);
  }
  return slots;
}

/** Money slots that show Money's own rows; the actions and a bank setup placed until read don't. */
const MONEY_ROW_SLOTS: ReadonlySet<string> = new Set(
  KIN_SPACE_HOME_SLOTS.money.flatMap((spec) =>
    spec.part === null || "when" in spec ? [] : [spec.slot],
  ),
);

/**
 * Whether a page's Money slots earn Money's search: one this viewer sees shows Money's rows. A
 * page of set-up actions alone has nothing that search would find on it.
 */
export function kinSpaceMoneySearches(
  blocks: readonly KinSpaceBlock[],
  ownerLevel: boolean | undefined,
): boolean {
  const parts = kinSpaceMoneyParts(blocks, ownerLevel);
  return kinSpaceVisibleBlocks(blocks).some(
    (block) => block.type === "slot" && parts.has(block.id) && MONEY_ROW_SLOTS.has(block.slot),
  );
}

/** Whether a view's block summary still matches a fetched page's snapshot and total count. */
export function kinSpaceSummaryMatchesPage(input: {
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
