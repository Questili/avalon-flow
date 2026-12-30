import type { AvalonEngineListBlock } from "@t3tools/contracts/avalonEngine";

import type {
  AvalonBlockLook,
  AvalonFigureLook,
  AvalonListLook,
  AvalonLookContext,
  AvalonPageLook,
} from "./lookTypes.ts";
import { avalonListHolds, avalonListLook } from "./spaceLook.ts";

/** Totals a page starts with; the rest wait in its menu. */
const TOTALS = 3;
/** Rows each list starts with where they stand under each other. */
const ROWS = 3;

/**
 * A Space's page with at most three totals: what is late first, then what no list says, such as money
 * or a percentage. A plain count waits with the rest, as `held` says. A page of nothing but totals
 * keeps them all, and so does a record's. A total counts everything, whatever a search
 * finds, so none stands above what it found.
 */
export function avalonCalmTotals(
  look: AvalonPageLook,
  searching = false,
): {
  readonly look: AvalonPageLook;
  readonly held: number;
} {
  const isOther = (one: AvalonBlockLook) => one._tag === "list" || one._tag === "bars";
  if (look.blocks.some((one) => one._tag === "record") || !look.blocks.some(isOther))
    return { look, held: 0 };
  if (searching)
    return {
      look: {
        ...look,
        blocks: look.blocks.filter((one) => one._tag !== "figures" && one._tag !== "bars"),
      },
      held: 0,
    };
  const all = look.blocks.flatMap((one) => (one._tag === "figures" ? one.items : []));
  const said = all.filter((one) => one.late || !one.counts);
  const shown = new Set<AvalonFigureLook>(
    [...said.filter((one) => one.late), ...said.filter((one) => !one.late)].slice(0, TOTALS),
  );
  const held = all.length - shown.size;
  if (held === 0) return { look, held };
  const blocks = look.blocks.flatMap((block): ReadonlyArray<AvalonBlockLook> => {
    if (block._tag !== "figures") return [block];
    const items = block.items.filter((one) => shown.has(one));
    return items.length === 0 ? [] : [{ ...block, items }];
  });
  return { look: { ...look, blocks }, held };
}

const isLate = (list: AvalonListLook) => list.rows.some((row) => row.tone === "late");

/** One row more is worth more than leaving it out. */
const firstOf = (rows: AvalonListLook["rows"]) =>
  rows.length <= ROWS + 1 ? rows : rows.slice(0, ROWS);

/**
 * A page under a row of tabs has no second one: its lists stand under each other, those with something
 * late first and empty ones left out. With nothing in any of them, the first says so for all. One that
 * would start with a row that already stands above it, as "All" does, comes last, by name alone.
 */
export function avalonStack(look: AvalonPageLook): {
  readonly blocks: ReadonlyArray<AvalonBlockLook>;
  /** The lists that show no rows of their own. */
  readonly named: ReadonlySet<string>;
  /** Several share the page, so each list starts with its first rows. */
  readonly short: boolean;
} {
  const lists = look.blocks.filter((one) => one._tag === "list");
  const held = lists.filter(avalonListHolds);
  // Which Space a list is from is worth its room only where two would read the same.
  const kept = (held.length > 0 ? held : lists.slice(0, 1)).map((one) =>
    one.from === null || lists.some((other) => other !== one && other.label === one.label)
      ? one
      : { ...one, from: null },
  );
  const above = look.blocks.filter((one) => one._tag !== "list" && one._tag !== "bars");
  const charts = look.blocks.filter((one) => one._tag === "bars");
  const seen = new Set<string>();
  const named = new Set<string>();
  const ordered = [...kept.filter(isLate), ...kept.filter((one) => !isLate(one))];
  for (const { id, rows } of ordered) {
    const first = firstOf(rows);
    if (first.some((row) => seen.has(row.id))) named.add(id);
    else for (const row of first) seen.add(row.id);
  }
  return {
    blocks: [
      ...above,
      ...ordered.filter((one) => !named.has(one.id)),
      ...charts,
      ...ordered.filter((one) => named.has(one.id)),
    ],
    named,
    short: kept.length + charts.length > 1,
  };
}

/** A list's first rows as plain rows, whatever it opens as. One just added here is always among them. */
export function avalonShortList(
  block: AvalonEngineListBlock,
  context: AvalonLookContext,
  landed?: string,
): AvalonListLook {
  const whole = avalonListLook(block, context, { view: "rows" });
  const first = firstOf(whole.rows);
  const added = first.some((row) => row.id === landed)
    ? undefined
    : whole.rows.find((row) => row.id === landed);
  const rows = added === undefined ? first : [added, ...first.slice(0, ROWS - 1)];
  return { ...whole, view: "rows", lanes: [], rows };
}
