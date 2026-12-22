import type { Rec } from "./reader.ts";

/** Below this, looking through a list is quicker than remembering what is in it. */
const FEW = 24;
/**
 * Where each record stands, and which records ever held a value. A list and the ones made from it
 * share this, so it may name too many but never too few: whoever reads it looks at the record too.
 */
type Known = {
  readonly at: Map<string, number>;
  readonly holding: Map<string, Map<string, Set<string>>>;
};
const known = new WeakMap<ReadonlyArray<Rec>, { readonly of: Known; readonly size: number }>();

const note = (some: Map<string, Set<string>>, value: unknown, id: string) => {
  if (typeof value !== "string") return;
  const had = some.get(value);
  if (had) had.add(id);
  else some.set(value, new Set([id]));
};
const knownOf = (list: ReadonlyArray<Rec>): Known => {
  const had = known.get(list);
  if (had !== undefined && had.size === list.length) return had.of;
  const of: Known = { at: new Map(list.map((one, i) => [one.id, i])), holding: new Map() };
  known.set(list, { of, size: list.length });
  return of;
};
const placeOf = (list: ReadonlyArray<Rec>, id: string): number => {
  const at = list.length < FEW ? undefined : knownOf(list).at.get(id);
  return at !== undefined && list[at]?.id === id ? at : list.findIndex((one) => one.id === id);
};

export const recIn = (list: ReadonlyArray<Rec>, id: string): Rec | undefined =>
  list[placeOf(list, id)];

/** The records whose field holds exactly this text or link, in the list's order. */
export const holding = (
  list: ReadonlyArray<Rec>,
  field: string,
  value: string,
): ReadonlyArray<Rec> => {
  if (list.length < FEW) return list.filter((one) => one.f[field] === value);
  const { holding: fields } = knownOf(list);
  let some = fields.get(field);
  if (some === undefined) {
    some = new Map();
    for (const one of list) note(some, one.f[field], one.id);
    fields.set(field, some);
  }
  return [...(some.get(value) ?? [])]
    .map((id) => placeOf(list, id))
    .filter((at) => list[at]?.f[field] === value)
    .toSorted((a, b) => a - b)
    .map((at) => list[at]!);
};

/** The list with this record at its end, or in its own place. */
export const withRec = (list: ReadonlyArray<Rec>, rec: Rec, fresh: boolean): Rec[] => {
  const next = list.slice();
  const at = fresh ? list.length : placeOf(list, rec.id);
  if (at < 0) return next;
  next[at] = rec;
  const had = known.get(list);
  if (had !== undefined && had.size === list.length) {
    had.of.at.set(rec.id, at);
    for (const [field, some] of had.of.holding) note(some, rec.f[field], rec.id);
    known.set(next, { of: had.of, size: next.length });
  }
  return next;
};
