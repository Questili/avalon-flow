import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { cx, empty, type Rec, run } from "../engine.ts";
import { type Node, walk } from "../lang.ts";
import type { Cmd, SpaceStore, Who } from "../types.ts";
import { rightsOf } from "./rights.ts";

/** The fields of its own record a start is worked out from, or none when it reads anything else. */
const ownReads = (node: Node | undefined): ReadonlyArray<string> => {
  const names: Array<string> = [];
  let isOwn = node !== undefined;
  if (node !== undefined)
    walk(node, (one) => {
      if (one.op === "field") names.push(one.name);
      else if (!["lit", "if", "blank", "not", "bin", "cmp", "round", "days_in"].includes(one.op))
        isOwn = false;
    });
  return isOwn ? names : [];
};
const isBlank = (value: unknown) => (value ?? null) === null || value === "";

/**
 * A field that starts from others of its own record gets that start when those are first said later,
 * as it would have when the record was added: a client's days to pay from terms typed afterwards.
 * Taking that save back empties it again.
 */
export const withLaterStarts = Effect.fn("SpaceEngine.withLaterStarts")(function* <T extends Cmd>(
  asker: {
    readonly store: SpaceStore;
    readonly org: string;
    readonly who: Who;
    readonly today: string;
  },
  sent: ReadonlyArray<T>,
  undoes: number | undefined,
): Effect.fn.Return<ReadonlyArray<T>, SqlError> {
  const { store, org, who, today } = asker;
  const [edit, another] = sent;
  if (edit?.do !== "edit" || another !== undefined) return sent;
  const { c } = yield* store.company(org);
  const row = yield* store.record(org, who, edit.id);
  const kind = row && c.kinds[row.kind];
  if (row === undefined || kind === undefined) return sent;
  const rights = rightsOf(c, who);
  const fields = Object.values(kind.fields).filter(
    ({ name, d, start }) =>
      !d.auto &&
      !(name in edit.with) &&
      name in row.cells &&
      rights.fills(kind.name, "edit", name, row) &&
      ownReads(start).some((read) => read in edit.with),
  );
  if (fields.length === 0) return sent;
  const taken =
    undoes === undefined
      ? undefined
      : (yield* store.history(org, who, edit.id))?.find((change) => change.seq === undoes);
  const more = fields.flatMap(({ name, start }): ReadonlyArray<readonly [string, unknown]> => {
    if (undoes !== undefined)
      return taken !== undefined && name in taken.became && isBlank(taken.was[name])
        ? [[name, null]]
        : [];
    // Once there was something to go by, an empty field was left empty.
    if (!isBlank(row.cells[name]) || ownReads(start).some((read) => !isBlank(row.cells[read])))
      return [];
    const value = run(cx(c, empty(c, today), who.id), start!, {
      id: row.id,
      kind: row.kind,
      rev: row.rev,
      stage: row.stage ?? "",
      cur: row.currency ?? "",
      f: { ...row.cells, ...edit.with } as Rec["f"],
      by: "",
      at: "",
      changed: "",
      since: "",
    });
    return isBlank(value) ? [] : [[name, value]];
  });
  return more.length === 0
    ? sent
    : [{ ...edit, with: { ...edit.with, ...Object.fromEntries(more) } }];
});
