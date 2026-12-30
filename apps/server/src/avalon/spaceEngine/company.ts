// Several Spaces as one company: one map of kinds, each with one home, and what each Space adds to another's.
import {
  compile,
  grantsIn,
  named,
  Problem,
  type C,
  type Def,
  type FieldDef,
  type Worked,
  type KindDef,
} from "./lang.ts";
import type { Source } from "./types.ts";
import { yamlOf } from "./yaml.ts";

export type Combined = {
  def: Def;
  /** Which Space each kind belongs to. */
  homes: Map<string, string>;
  /** Which Space added "kind.name" to another Space's kind; also which one owns a figure. */
  added: Map<string, string>;
  /** The kinds of other Spaces each Space says it uses. */
  uses: Map<string, Set<string>>;
  problems: Problem[];
};
type Step = Record<string, unknown>;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;
/** Every object already has something called "constructor", so nothing of ours is. */
const isName = (name: string) => NAME.test(name) && !(name in Object.prototype);
/** A copy whose maps hold only what was written in them. */
const bare = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(bare)
    : isMap(x)
      ? named(Object.entries(x).map(([name, one]) => [name, bare(one)]))
      : x;
const isMap = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);

/** A figure keeps its Space's name in front, so two Spaces can both have one called "late". */
const prefixed = (space: string, st: Step): Step => {
  if (!isMap(st.expect)) return st;
  const expect = Object.fromEntries(
    Object.entries(st.expect).map(([n, v]) => [n.includes(".") ? n : `${space}__${n}`, v]),
  );
  return { ...st, expect };
};

/**
 * One holder each, and only one level. A held Space that isn't live is no problem here: it is put
 * away, and takes its place again when it comes back.
 */
function holdProblems(defs: ReadonlyArray<Def>, alone = false): ReadonlyArray<Problem> {
  const names = new Map(defs.map((d) => [d.space, d.name]));
  const holder = new Map<string, Def>();
  return defs.flatMap((d) => {
    const place = alone ? "holds" : `${d.space}: holds`;
    return (d.holds ?? []).flatMap((part) => {
      const other = holder.get(part);
      const inner = defs.find((one) => one.space === part)?.holds ?? [];
      if (other === undefined) holder.set(part, d);
      const name = names.get(part) ?? part;
      const say =
        part === d.space
          ? `${d.name} can't be inside itself.`
          : other === d
            ? `${name} is here twice.`
            : other !== undefined
              ? `${name} is already inside ${other.name}. A Space can be in one place only.`
              : inner.length > 0
                ? `${name} holds other Spaces, so it can't go inside ${d.name}.`
                : undefined;
      return say === undefined ? [] : [new Problem(place, say)];
    });
  });
}

export function combine(defs: ReadonlyArray<Def>, alone: boolean): Combined {
  const problems: Problem[] = [];
  const homes = new Map<string, string>();
  const added = new Map<string, string>();
  const uses = new Map<string, Set<string>>();
  const report = (place: string, say: string, fits: string[] = []) =>
    void problems.push(new Problem(place, say, fits));
  /** Apps, tables and addresses carry these names, so each has to be plain; `words` says the rest. */
  const checkNames = (place: string, group: unknown) => {
    for (const name of Object.keys(isMap(group) ? group : {}))
      if (!isName(name))
        report(
          `${place}.${name}`,
          `"${name}" can't be a name. Use small letters and _, and put what people read under words.`,
        );
  };
  // Automations stay with the Space that wrote them; lang.ts reads each Space's own.
  const def: Required<Omit<Def, "automations" | "icon">> = {
    space: alone ? (defs[0]?.space ?? "") : "company",
    name: alone ? (defs[0]?.name ?? "") : "Company",
    holds: [],
    uses: {},
    kinds: named(),
    figures: named(),
    roles: named(),
    screens: named(),
    examples: [],
  };
  const known: Def[] = [];
  for (const d of defs) {
    if (!isMap(d) || typeof d.space !== "string" || !isName(d.space)) {
      report("space", "A Space needs an id: small letters, digits and _, starting with a letter.");
      continue;
    }
    if (uses.has(d.space)) {
      report("space", `Two Spaces are called "${d.space}".`);
      continue;
    }
    uses.set(d.space, new Set(Object.keys(d.uses ?? {})));
    known.push(d);
  }
  problems.push(...holdProblems(known, alone));
  for (const d of known)
    for (const [k, kind] of Object.entries(d.kinds ?? {})) {
      const home = homes.get(k);
      const place = alone ? `kinds.${k}` : `${d.space}: kinds.${k}`;
      if (home) report(place, `${home} already has a kind called "${k}". Use that one.`, [k]);
      else if (!isName(k) || k === "also")
        report(place, `"${k}" can't be a name. Use small letters and _.`);
      else if (!isMap(kind)) report(place, "A kind needs its fields.");
      else {
        const made = bare(kind) as KindDef;
        made.fields ??= named();
        def.kinds[k] = made;
        homes.set(k, d.space);
        for (const name of [...Object.keys(made.fields), ...Object.keys(made.values ?? {})]) {
          if (!isName(name) || ["stage", "id", "currency", "this"].includes(name))
            report(`${place}.${name}`, `"${name}" can't be the name of a field or value.`);
          if (name in made.fields && made.values?.[name] !== undefined)
            report(`${place}.${name}`, `"${name}" is both a field and a value.`);
        }
        checkNames(`${place}.stages`, made.stages);
        if (made.stages && "previous" in made.stages)
          report(
            `${place}.stages.previous`,
            `"previous" is reserved for a move back to the stage a record had.`,
          );
        checkNames(`${place}.moves`, made.moves);
      }
    }
  for (const d of known)
    for (const [k, more] of Object.entries(d.uses ?? {})) {
      const place = `${d.space}: uses.${k}`;
      const kind = def.kinds[k];
      if (!kind || homes.get(k) === d.space) {
        report(
          place,
          kind ? `${k} is this Space's own. Change it under kinds.` : `No Space has a kind "${k}".`,
          kind ? [] : [...homes.keys()].filter((h) => homes.get(h) !== d.space),
        );
        continue;
      }
      for (const [part, given] of Object.entries(more ?? {})) {
        if (part !== "fields" && part !== "values") {
          report(
            `${place}.${part}`,
            `Only ${homes.get(k)} may set ${part} on ${k}. Another Space adds fields and values.`,
            ["fields", "values"],
          );
          continue;
        }
        for (const [name, x] of Object.entries(given ?? {})) {
          const at = `${place}.${part}.${name}`;
          if (!isName(name) || ["stage", "id", "currency"].includes(name))
            report(at, `"${name}" can't be the name of a field or value.`);
          else if (kind.fields[name] !== undefined || kind.values?.[name] !== undefined)
            report(
              at,
              `${k} already has "${name}", from ${added.get(`${k}.${name}`) ?? homes.get(k)}.`,
            );
          else if (part === "values") {
            (kind.values ??= named())[name] = (isMap(x) ? bare(x) : String(x)) as Worked;
            added.set(`${k}.${name}`, d.space);
          } else if (!isMap(x) || typeof (x as FieldDef).type !== "string")
            report(at, "A field needs its type.");
          else if ((x as FieldDef).need || (x as FieldDef).need_at || (x as FieldDef).part)
            report(
              at,
              `A field added to another Space's kind can't be needed or make ${k} a part: ${homes.get(k)} would stop working as it does.`,
            );
          else {
            kind.fields[name] = bare(x) as FieldDef;
            added.set(`${k}.${name}`, d.space);
          }
        }
      }
    }
  for (const d of known) {
    const own = (name: string) => (alone ? name : `${d.space}__${name}`);
    const within = alone ? "" : `${d.space}: `;
    checkNames(`${within}figures`, d.figures);
    checkNames(`${within}roles`, d.roles);
    checkNames(`${within}screens`, d.screens);
    for (const [f, src] of Object.entries(d.figures ?? {})) {
      def.figures[own(f)] = src;
      added.set(`figures.${own(f)}`, d.space);
    }
    for (const r of Object.keys(d.roles ?? {})) {
      const role = (def.roles[r] ??= named());
      for (const [k, g] of grantsIn(d, r)) {
        const home = homes.get(k);
        if (home && home !== d.space)
          report(`${d.space}: roles.${r}.${k}`, `Only ${home} says who may see and change ${k}.`);
        else role[k] = g;
      }
    }
    for (const [s, blocks] of Object.entries(d.screens ?? {}))
      def.screens[own(s)] = named(
        Object.entries(blocks ?? {}).map(([b, x]) =>
          !alone && isMap(x) && Array.isArray(x.figures)
            ? [b, { ...x, figures: x.figures.map((f) => own(String(f))) }]
            : [b, x],
        ),
      );
    for (const e of d.examples ?? [])
      def.examples.push(
        alone
          ? e
          : {
              ...e,
              say: `${d.space}: ${e.say}`,
              steps: e.steps.map((st) => prefixed(d.space, st)),
            },
      );
  }
  return { def, homes, added, uses, problems };
}
/**
 * Reads each Space's own words, then compiles them together. A Space that can't be read is a problem
 * too. `inUse` as in `compile`.
 */
export function compileSources(
  sources: ReadonlyArray<Pick<Source, "space" | "body">>,
  inUse = false,
  published: ReadonlyArray<Pick<Source, "space" | "body">> = [],
): {
  c: C;
  defs: Def[];
  problems: Problem[];
} {
  const unread: Problem[] = [];
  const defs: Def[] = [];
  const keptSpaces = new Set<string>();
  for (const source of sources) {
    const { space } = source;
    try {
      const d = yamlOf(source);
      if (!isMap(d)) throw new Error("It is empty.");
      if (d.space !== space)
        unread.push(
          new Problem(`${space}: space`, `This says it is "${String(d.space)}".`, [space]),
        );
      const def = d as unknown as Def;
      // A legacy date alone never scheduled anything. Keep that behaviour while its Space stays live.
      const kept =
        inUse || published.some((old) => old.space === space && old.body === source.body);
      if (kept) keptSpaces.add(space);
      if (
        kept &&
        Object.values(def.kinds ?? {}).some((kind) => typeof kind?.repeats === "string")
      ) {
        const copy = structuredClone(def);
        for (const kind of Object.values(copy.kinds))
          if (typeof kind?.repeats === "string") delete kind.repeats;
        defs.push(copy);
      } else defs.push(def);
    } catch (e) {
      unread.push(new Problem(space, (e as Error).message));
    }
  }
  const { c, problems } = compile(defs, inUse, keptSpaces);
  return {
    defs,
    c: unread.length === 0 ? c : { ...c, unruled: true },
    problems: [...unread, ...problems],
  };
}
