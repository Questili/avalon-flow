import type { Rec } from "./reader.ts";

/** Below this, looking through a list is quicker than remembering what is in it. */
const FEW = 24;
/**
 * Where each record stands, and which records ever held a value. A list and the ones made from it
 * share this, so it may name too many but never too few: whoever reads it looks at the record too.
 */
type Known = {
  /** Every place a record has had in any of them: nearly always the one. */
  readonly at: Map<string, number | ReadonlyArray<number>>;
  readonly holding: Map<string, Map<string, Set<string>>>;
  /** Every record any of them has held: what a field first asked about late is known from. */
  readonly ever: Array<Rec>;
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
  const of: Known = {
    at: new Map(list.map((one, i) => [one.id, i])),
    holding: new Map(),
    ever: list.slice(),
  };
  known.set(list, { of, size: list.length });
  return of;
};
const placeOf = (list: ReadonlyArray<Rec>, id: string): number => {
  if (list.length < FEW) return list.findIndex((one) => one.id === id);
  const at = knownOf(list).at.get(id);
  if (at === undefined) return -1;
  if (typeof at === "number") return list[at]?.id === id ? at : -1;
  return at.find((one) => list[one]?.id === id) ?? -1;
};
const placed = ({ at }: Known, id: string, place: number) => {
  const had = at.get(id);
  if (had === undefined) at.set(id, place);
  else if (typeof had === "number") {
    if (had !== place) at.set(id, [had, place]);
  } else if (!had.includes(place)) at.set(id, [...had, place]);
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
  const { holding: fields, ever } = knownOf(list);
  let some = fields.get(field);
  if (some === undefined) {
    some = new Map();
    for (const one of ever) note(some, one.f[field], one.id);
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
  if (list.length >= FEW) {
    // Known before the next list is made, or each of thousands would be gone through from the start.
    const of = knownOf(list);
    placed(of, rec.id, at);
    of.ever.push(rec);
    for (const [field, some] of of.holding) note(some, rec.f[field], rec.id);
    known.set(next, { of, size: next.length });
  }
  return next;
};
