import type {
  AvalonEngineTransferColumn,
  AvalonEngineTransferField,
} from "@t3tools/contracts/avalonEngineTransfer";
import * as Effect from "effect/Effect";

import { nameFinder, type Named } from "./matching.ts";

const LOOKED_AT = 50;
const FOUND = 0.8;
/** Names compared letter by letter, for each link. After that only the very same ones count. */
const EFFORT = 20_000;

/**
 * A column nothing matched, whose cells are names of records a link leads to, is that link: "Party"
 * holding clients. Only where one link and one column fit.
 */
export const guessLinks = Effect.fn("SpaceTransfer.guessLinks")(function* <E, R>(
  columns: ReadonlyArray<AvalonEngineTransferColumn>,
  rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>,
  fields: ReadonlyArray<AvalonEngineTransferField>,
  namesOf: (kind: string) => Effect.Effect<ReadonlyArray<Named>, E, R>,
) {
  const open = fields.filter(
    (field) => field.kind === "link" && !columns.some((one) => one.target === field.name),
  );
  const free = columns.flatMap((one) => {
    const cells = [
      ...new Set(rows.slice(0, LOOKED_AT).flatMap((row) => row.cells[one.index]?.trim() || [])),
    ];
    return one.target === "skip" && cells.some((cell) => /\p{L}{2}/u.test(cell))
      ? [{ index: one.index, cells }]
      : [];
  });
  if (free.length === 0) return columns;
  const hits: Array<{ readonly field: string; readonly index: number; readonly same: number }> = [];
  for (const { linkKind, name } of open) {
    if (linkKind === undefined) continue;
    const names = yield* namesOf(linkKind);
    const exact = nameFinder(names, { left: 0, missed: false });
    const near = nameFinder(names, { left: EFFORT, missed: false });
    for (const { cells, index } of free) {
      const same = cells.filter((cell) => exact.match(cell)._tag === "found").length;
      // Projects named after their client are near every client's name, so one has to be the very same.
      if (same === 0) continue;
      const found = cells.filter((cell) => near.match(cell)._tag === "found").length;
      if (Math.max(same, found) >= cells.length * FOUND) hits.push({ field: name, index, same });
    }
  }
  const best = (of: typeof hits) => {
    const [first, second] = of.toSorted((a, b) => b.same - a.same);
    return first !== undefined && first.same !== second?.same ? first : undefined;
  };
  return columns.map((one) => {
    const hit = best(hits.filter((other) => other.index === one.index));
    return hit && best(hits.filter((other) => other.field === hit.field)) === hit
      ? { ...one, target: hit.field, guessed: true }
      : one;
  });
});
