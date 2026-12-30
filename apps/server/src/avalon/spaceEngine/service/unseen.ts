import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import type { C, CGrant } from "../lang.ts";
import { cx, empty, run, type Cell, type Rec } from "../reader.ts";
import { allReads, grantsOf } from "../sight.ts";
import type { SpaceStore, Who } from "../types.ts";

type Given = Readonly<Record<string, unknown>>;
const idsIn = (value: unknown): ReadonlyArray<string> =>
  (Array.isArray(value) ? value : [value]).filter(
    (one): one is string => typeof one === "string" && one !== "",
  );
/** Who these fields give a record to, apart from whoever is writing it. */
export const givenTo = (c: C, kind: string, given: Given, me: string): ReadonlyArray<string> =>
  [
    ...new Set(
      Object.entries(given).flatMap(([name, value]) => {
        const ty = c.kinds[kind]?.fields[name]?.ty.t;
        return ty === "person" || ty === "people" ? idsIn(value) : [];
      }),
    ),
  ].filter((id) => id !== me && id !== "me");

/**
 * Of those a record is being given to, who wouldn't be able to open it. Only what is sure is said:
 * a rule that asks more than the record itself says stays unsaid.
 */
export const unseenBy = Effect.fn("SpaceEngine.unseenBy")(function* (
  store: SpaceStore,
  org: string,
  asker: Who,
  people: ReadonlyArray<{ readonly id: string; readonly owner: boolean }>,
  record: { readonly kind: string; readonly id?: string | undefined; readonly given: Given },
): Effect.fn.Return<
  ReadonlyArray<{ readonly person: string; readonly link?: string }>,
  SqlError.SqlError
> {
  const { c } = yield* store.company(org);
  const at = c.kinds[record.kind];
  if (at === undefined) return [];
  if (!asker.owner && !grantsOf(c, asker, record.kind).some((one) => one.do.size > 0)) return [];
  const had = record.id === undefined ? undefined : yield* store.record(org, asker, record.id);
  if (record.id !== undefined && had === undefined) return [];
  const given: Given = { ...had?.cells, ...record.given };
  const above = [...at.follows, ...(at.part ? [at.part.field] : [])];
  // Only of a record the asker may open themselves, or this would say who can open any other.
  const up: Array<{ readonly link: string; readonly id: string }> = [];
  for (const link of above)
    for (const id of idsIn(given[link]))
      if ((yield* store.record(org, asker, id)) !== undefined) up.push({ link, id });
  const named = givenTo(c, record.kind, record.given, asker.id);
  const found = yield* Effect.forEach(named, (id) =>
    Effect.gen(function* () {
      const them = people.find((one) => one.id === id);
      if (them === undefined || them.owner) return [];
      const who = yield* store.who(org, them);
      for (const { link, id: on } of up)
        if ((yield* store.record(org, who, on)) === undefined) return [{ person: id, link }];
      const grants = grantsOf(c, who, record.kind);
      if (grants.length === 0) return [{ person: id }];
      if (at.part) return [];
      const shut = grants.every((one) => shutTo(c, one, record.kind, given, had?.stage, id));
      return shut ? [{ person: id }] : [];
    }),
  );
  return found.flat();
});

/** Whether a role's rule surely leaves this record out for them, by what the record itself says. */
const shutTo = (
  c: C,
  grant: CGrant,
  kind: string,
  given: Given,
  stage: string | null | undefined,
  id: string,
): boolean => {
  if (grant.see === undefined) return false;
  const at = c.kinds[kind]!;
  const own = allReads(c, grant.see, kind).every(
    (one) =>
      one.kind === kind &&
      one.steps.length === 0 &&
      (one.name === "stage" || one.name in at.values || one.name in given),
  );
  if (!own) return false;
  const rec: Rec = {
    id: "",
    kind,
    rev: 0,
    stage: stage ?? at.stages[0] ?? "",
    cur: "",
    f: Object.fromEntries(
      Object.entries(at.fields).map(([name, { ty }]) => {
        const said = given[name] ?? null;
        const isOne = ty.t === "person" || ty.t === "link";
        return [name, (isOne ? (idsIn(said)[0] ?? null) : said) as Cell];
      }),
    ),
    by: "",
    at: "",
    changed: "",
    since: "",
  };
  return run(cx(c, empty(c, ""), id), grant.see, rec) !== true;
};
