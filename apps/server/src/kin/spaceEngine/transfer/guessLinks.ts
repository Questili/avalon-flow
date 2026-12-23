import type { KinEngineTransferColumn, KinEngineTransferField } from "@t3tools/contracts";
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
  columns: ReadonlyArray<KinEngineTransferColumn>,
  rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>,
  fields: ReadonlyArray<KinEngineTransferField>,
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
  const hits: Array<{ readonly field: string; readonly index: number }> = [];
  for (const { linkKind, name } of open) {
    if (linkKind === undefined) continue;
    const finder = nameFinder(yield* namesOf(linkKind), { left: EFFORT, missed: false });
    for (const { cells, index } of free)
      if (
        cells.filter((cell) => finder.match(cell)._tag === "found").length >=
        cells.length * FOUND
      )
        hits.push({ field: name, index });
  }
  return columns.map((one) => {
    const mine = hits.filter((hit) => hit.index === one.index);
    const [hit] = mine;
    return hit &&
      mine.length === 1 &&
      hits.filter((other) => other.field === hit.field).length === 1
      ? { ...one, target: hit.field, guessed: true }
      : one;
  });
});
