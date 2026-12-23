import { fieldWord, listed, manyOf, oneOf } from "../build/words.ts";
import { checksOf, cx, type Rec, type State } from "../engine.ts";
import { largest, placesOf, show, walk, type C, type Node } from "../lang.ts";

const NAMED = 5;

/** Records a new version would leave wrong, before anyone has looked up what they are called. */
export type Unfit = {
  readonly place: string;
  readonly ids: ReadonlyArray<string>;
  /** "2 visits are at…: Shop and Sign." */
  readonly say: (called: ReadonlyMap<string, string>) => string;
};
const said = (
  c: C,
  place: string,
  kind: string,
  records: ReadonlyArray<Rec>,
  what: (one: boolean) => string,
): Unfit => {
  const ids = records.slice(0, NAMED).map((rec) => rec.id);
  const more = records.length - ids.length;
  const one = records.length === 1;
  const who = one ? oneOf(c.def, kind) : manyOf(c.def, kind);
  return {
    place,
    ids,
    say: (called) => {
      const names = ids.map((id) => (called.has(id) ? `“${called.get(id)!}”` : id));
      return `${records.length} ${who} ${what(one)}: ${listed([...names, ...(more > 0 ? [`${more} more`] : [])])}.`;
    },
  };
};

/** Live records whose kind, step, choice or sort of value the new definition doesn't have. */
export function lostPlaces(was: C, now: C, records: ReadonlyArray<Rec>): ReadonlyArray<Unfit> {
  const out: Array<Unfit> = [];
  for (const [kind, all] of Map.groupBy(records, (rec) => rec.kind)) {
    const before = was.kinds[kind]!;
    const after = now.kinds[kind];
    const place = `kinds.${kind}`;
    const lost = (at: string, some: ReadonlyArray<Rec>, what: (one: boolean) => string) => {
      if (some.length > 0) out.push(said(was, at, kind, some, what));
    };
    if (after === undefined) {
      lost(
        place,
        all,
        (one) =>
          `${one ? "is" : "are"} kept now, and that version has no place for ${one ? "it" : "them"}`,
      );
      continue;
    }
    if (!!before.d.posted !== !!after.d.posted)
      lost(
        `${place}.posted`,
        all,
        (one) => `${one ? "was" : "were"} added under other rules about what can be changed`,
      );
    for (const [stage, some] of Map.groupBy(all, (rec) => rec.stage))
      if (before.stages.length > 0 && !after.stages.includes(stage))
        lost(
          `${place}.stages.${stage}`,
          some,
          (one) =>
            `${one ? "is" : "are"} at “${stage.replaceAll("_", " ")}”, a step that version doesn't have`,
        );
    for (const [name, field] of Object.entries(before.fields)) {
      const next = after.fields[name];
      if (next === undefined) continue;
      const word = fieldWord(was.def, kind, name);
      const filled = all.filter((rec) => (rec.f[name] ?? null) !== null);
      const at = `${place}.fields.${name}`;
      if (field.ty.t === "choice" && next.ty.t === "choice") {
        const { of } = next.ty;
        for (const [value, some] of Map.groupBy(filled, (rec) => String(rec.f[name])))
          if (!of.includes(value))
            lost(
              at,
              some,
              (one) =>
                `${one ? "has" : "have"} ${word} “${value.replaceAll("_", " ")}”, a choice that version doesn't have`,
            );
      } else if (show(field.ty) !== show(next.ty))
        lost(at, filled, (one) => `${one ? "has" : "have"} a ${word} that version can't read`);
    }
  }
  return out;
}

/**
 * The same for a Space that comes back when what it was can't be read any more: records already in
 * the new tables, at a step or with a choice the new definition doesn't have.
 */
export function strayPlaces(was: C, now: C, records: ReadonlyArray<Rec>): ReadonlyArray<Unfit> {
  const strays = records.filter((rec) => was.kinds[rec.kind] === undefined && !rec.undone);
  return [...Map.groupBy(strays, (rec) => rec.kind)].flatMap(([kind, all]) => {
    const { stages, fields } = now.kinds[kind]!;
    const lost = all.filter(
      (rec) =>
        (stages.length > 0 && !stages.includes(rec.stage)) ||
        Object.entries(fields).some(([name, { ty }]) => {
          const value = rec.f[name] ?? null;
          return ty.t === "choice" && value !== null && !ty.of.includes(String(value));
        }),
    );
    if (lost.length === 0) return [];
    const what = (one: boolean) =>
      `${one ? "is" : "are"} at a step or ${one ? "has" : "have"} a choice that version doesn't have`;
    return [said(now, `kinds.${kind}`, kind, lost, what)];
  });
}

/** Records with a number of more decimals than its field keeps now: it would be read cut short. */
export function strayValues(was: C, now: C, records: ReadonlyArray<Rec>): ReadonlyArray<Unfit> {
  const live = records.filter((rec) => was.kinds[rec.kind] !== undefined && !rec.undone);
  return [...Map.groupBy(live, (rec) => rec.kind)].flatMap(([kind, all]) =>
    Object.values(now.kinds[kind]!.fields).flatMap(({ name, ty }) => {
      const places = placesOf(ty);
      const stray = all.filter((rec) => {
        const value = rec.f[name];
        return typeof value === "number" && Number(value.toFixed(places)) !== value;
      });
      if (stray.length === 0) return [];
      const what = (one: boolean) =>
        `${one ? "has" : "have"} ${fieldWord(now.def, kind, name)} with more decimals than that version keeps`;
      return [said(now, `kinds.${kind}.fields.${name}`, kind, stray, what)];
    }),
  );
}

/** Records, reversed ones too, with a number that no longer fits once its field keeps more decimals. */
export function outgrown(was: C, now: C, records: ReadonlyArray<Rec>): ReadonlyArray<Unfit> {
  return [...Map.groupBy(records, (rec) => rec.kind)].flatMap(([kind, all]) =>
    Object.entries(was.kinds[kind]!.fields).flatMap(([name, { ty }]) => {
      const next = now.kinds[kind]?.fields[name]?.ty;
      if (next === undefined || next.t !== ty.t || placesOf(next) <= placesOf(ty)) return [];
      const places = placesOf(next);
      const over = all.filter((rec) => {
        const value = rec.f[name];
        return typeof value === "number" && Math.abs(value) * 10 ** places > largest(places);
      });
      if (over.length === 0) return [];
      const what = (one: boolean) =>
        `${one ? "has" : "have"} ${fieldWord(was.def, kind, name)} too large to keep with ${places} decimals`;
      return [said(was, `kinds.${kind}.fields.${name}`, kind, over, what)];
    }),
  );
}

/** What decides which records of a kind clash, with every value it goes by written out. */
const clashes = (c: C, kind: string) => {
  const { unique, apart } = c.kinds[kind]!;
  const seen = new Set<string>();
  const parts: Array<unknown> = [c.kinds[kind]!.d.unique, c.kinds[kind]!.d.apart];
  const follow = (node: Node | undefined) => {
    if (node === undefined) return;
    walk(node, (one) => {
      if (one.op !== "value" || seen.has(`${one.kind}.${one.name}`)) return;
      seen.add(`${one.kind}.${one.name}`);
      const { node } = c.kinds[one.kind]!.values[one.name]!;
      parts.push(node);
      follow(node);
    });
  };
  for (const node of [unique?.where, apart?.where, apart?.from, apart?.to]) follow(node);
  return JSON.stringify(parts);
};
/** Every record that breaks a rule of this definition, by rule. */
function broken(c: C, state: State, skip: (kind: string) => boolean) {
  const x = cx(c, state);
  const out = new Map<
    string,
    { readonly say: string; readonly kind: string; readonly at: string; readonly recs: Rec[] }
  >();
  for (const check of checksOf(c).all) {
    // Comparing every record with every other is only worth it when what is compared has changed.
    if (check.compares && skip(check.kind)) continue;
    const recs = (state.by[check.kind] ?? []).filter((rec) => !rec.undone && check.bad(x, rec));
    if (recs.length === 0) continue;
    const at = `kinds.${check.kind}.${check.compares ? "" : "rules."}${check.name}`;
    out.set(at, { say: check.say, kind: check.kind, at, recs });
  }
  return out;
}

/** Records that keep the live rules and would break the new ones. */
export function brokenRules(
  was: { readonly c: C; readonly state: State },
  now: { readonly c: C; readonly state: State },
): ReadonlyArray<Unfit> {
  const same = (kind: string) =>
    was.c.kinds[kind] !== undefined && clashes(was.c, kind) === clashes(now.c, kind);
  const found = [...broken(now.c, now.state, same).values()];
  if (found.length === 0) return [];
  const before = broken(was.c, was.state, same);
  return found.flatMap(({ at, kind, say, recs }) => {
    const already = new Set(before.get(at)?.recs.map((rec) => rec.id));
    const fresh = recs.filter((rec) => !already.has(rec.id));
    if (fresh.length === 0) return [];
    return [
      said(
        now.c,
        at,
        kind,
        fresh,
        (one) => `${one ? "breaks" : "break"} a rule of that version, “${say}”`,
      ),
    ];
  });
}
