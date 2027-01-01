import type { AvalonEngineListBlock } from "@t3tools/contracts/avalonEngine";

import type {
  AvalonBlockLook,
  AvalonListLook,
  AvalonLookContext,
  AvalonPageLook,
} from "./lookTypes.ts";
import { avalonListHolds, avalonListLook } from "./spaceLook.ts";

/** Rows each list starts with where they stand under each other. */
const ROWS = 3;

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
  const above = look.blocks.filter((one) => one._tag !== "list");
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
      ...ordered.filter((one) => named.has(one.id)),
    ],
    named,
    short: kept.length > 1,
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
