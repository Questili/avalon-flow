import { fieldWord, listed, manyOf, oneOf } from "../build/words.ts";
import { checksOf, cx, type Check, type Rec, type State } from "../engine.ts";
import {
  largest,
  placesOf,
  show,
  walk,
  type C,
  type CKind,
  type Field,
  type Node,
} from "../lang.ts";
import type { GoingBack } from "../types.ts";
import { type LeftUnread, spaceOf, STAGE } from "./catalog.ts";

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
  records: ReadonlyArray<Pick<Rec, "id">>,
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

/** How a new version is called in what stands in its way. */
const THAT = "that version";
export const versionCalled = (back: number | undefined) =>
  back === undefined ? THAT : `version ${back}`;

/** What going back means for a detail of a record. */
export type Going = {
  /** The version, when no card says what is given up. */
  readonly hides?: number | undefined;
  /** Nobody moved it since from the stage it got. */
  readonly isUnmoved: (rec: Rec) => boolean;
  readonly isWrittenSince: (rec: Rec, name: string) => boolean;
  /** It is another by then, or read from elsewhere, so what it holds now says nothing. */
  readonly isApart: (rec: Rec, name: string) => boolean;
};
/**
 * Live records whose kind, stage, choice or sort of value the new definition doesn't have. When it
 * goes back with no card to say what is given up, a detail someone filled in since counts as well.
 */
export function lostPlaces(
  was: C,
  now: C,
  records: ReadonlyArray<Rec>,
  going?: Going,
): ReadonlyArray<Unfit> {
  const that = versionCalled(going?.hides);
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
          `${one ? "is" : "are"} kept now, and ${that} has no place for ${one ? "it" : "them"}`,
      );
      continue;
    }
    if (!!before.d.posted !== !!after.d.posted)
      lost(
        `${place}.posted`,
        all,
        (one) => `${one ? "was" : "were"} added under other rules about what can be changed`,
      );
    // Back to before it had stages, one nobody moved loses nothing.
    const placed = all.filter(
      (rec) =>
        going?.isApart(rec, STAGE) !== true &&
        !(after.stages.length === 0 && going?.isUnmoved(rec) === true),
    );
    for (const [stage, some] of Map.groupBy(placed, (rec) => rec.stage))
      if (before.stages.includes(stage) && !after.stages.includes(stage))
        lost(
          `${place}.stages.${stage}`,
          some,
          (one) =>
            `${one ? "is" : "are"} at “${stage.replaceAll("_", " ")}”, a stage ${that} doesn't have`,
        );
    for (const [name, field] of Object.entries(before.fields)) {
      const next = after.fields[name];
      if (next === undefined && going?.hides === undefined) continue;
      const word = fieldWord(was.def, kind, name);
      const filled = all.filter(
        (rec) =>
          (rec.f[name] ?? null) !== null &&
          (next === undefined ? going!.isWrittenSince(rec, name) : !going?.isApart(rec, name)),
      );
      const at = `${place}.fields.${name}`;
      if (next === undefined) {
        const { start } = field;
        // What the app put there by itself is no loss: nobody wrote it.
        const written = filled.filter((rec) => start?.op !== "lit" || rec.f[name] !== start.v);
        lost(
          at,
          written,
          (one) => `${one ? "has" : "have"} ${word} filled in since, which ${that} doesn't have`,
        );
        continue;
      }
      if (field.ty.t === "choice" && next.ty.t === "choice") {
        const { of } = next.ty;
        for (const [value, some] of Map.groupBy(filled, (rec) => String(rec.f[name])))
          if (!of.includes(value))
            lost(
              at,
              some,
              (one) =>
                `${one ? "has" : "have"} ${word} “${value.replaceAll("_", " ")}”, a choice ${that} doesn't have`,
            );
      } else if (show(field.ty) !== show(next.ty))
        lost(at, filled, (one) => `${one ? "has" : "have"} a ${word} ${that} can't read`);
    }
  }
  return out;
}

const versionOf = (back: ReadonlyArray<GoingBack>, c: C, kind: string, field: string) =>
  back.find(({ space }) => space === spaceOf(c, kind, field))?.version;
/** A detail of an earlier version that nobody can tell from another of that name. */
export const untold = (
  c: C,
  { kind, field }: { readonly kind: string; readonly field: string },
  back: ReadonlyArray<GoingBack>,
): Unfit => {
  const [word, that] = [
    fieldWord(c.def, kind, field),
    versionCalled(versionOf(back, c, kind, field)),
  ];
  return {
    place: `kinds.${kind}.fields.${field}`,
    ids: [],
    say: () =>
      `${manyOf(c.def, kind)} had more than one ${word}, and nobody can tell any more which was in ${that}.`.replace(
        /^./u,
        (first) => first.toUpperCase(),
      ),
  };
};
/** Records whose value in a detail that comes `back` is one it can't read. */
export const leftUnread = (
  now: C,
  unread: ReadonlyArray<LeftUnread>,
  back: ReadonlyArray<GoingBack>,
): ReadonlyArray<Unfit> => {
  const all = unread.flatMap(({ kind, field, type, live, rows }) => {
    const isChoice = type === "choice" && now.kinds[kind]!.fields[field]!.ty.t === "choice";
    return rows.map(({ id, value }) => ({
      id,
      about: { kind, field, live, choice: isChoice ? String(value) : undefined },
    }));
  });
  return [...Map.groupBy(all, ({ about }) => JSON.stringify(about)).values()].map((some) => {
    const { kind, field, live, choice } = some[0]!.about;
    const word = fieldWord(now.def, kind, field);
    const that = versionCalled(versionOf(back, now, kind, field));
    return said(now, `kinds.${kind}.fields.${field}`, kind, some, (one) => {
      const had = live ? (one ? "has" : "have") : "had";
      return choice === undefined
        ? `${had} a ${word} ${that} can't keep`
        : `${had} ${word} “${choice.replaceAll("_", " ")}”, a choice ${that} doesn't have`;
    });
  });
};

/** At a stage, or with a choice, its kind doesn't have. */
const isStray = ({ stages, fields }: CKind, rec: Rec) =>
  (stages.length > 0 && !stages.includes(rec.stage)) ||
  Object.values(fields).some(({ name, ty }) => {
    const value = rec.f[name] ?? null;
    return ty.t === "choice" && value !== null && !ty.of.includes(String(value));
  });
/** A number of more decimals than its field keeps. */
const isCutShort = ({ name, ty }: Field, rec: Rec) => {
  const value = rec.f[name];
  return typeof value === "number" && Number(value.toFixed(placesOf(ty))) !== value;
};
/** Whether a removed record still fits its kind: a new version never asks that of one that is gone. */
export const stillFits = (kind: CKind, rec: Rec) =>
  !isStray(kind, rec) && !Object.values(kind.fields).some((field) => isCutShort(field, rec));

/**
 * The same for a Space that comes back when what it was can't be read any more: records already in
 * the new tables, at a stage or with a choice the new definition doesn't have.
 */
export function strayPlaces(
  was: C,
  now: C,
  records: ReadonlyArray<Rec>,
  that: string = THAT,
): ReadonlyArray<Unfit> {
  const strays = records.filter((rec) => was.kinds[rec.kind] === undefined && !rec.undone);
  return [...Map.groupBy(strays, (rec) => rec.kind)].flatMap(([kind, all]) => {
    const lost = all.filter((rec) => isStray(now.kinds[kind]!, rec));
    if (lost.length === 0) return [];
    const what = (one: boolean) =>
      `${one ? "is" : "are"} at a stage or ${one ? "has" : "have"} a choice ${that} doesn't have`;
    return [said(now, `kinds.${kind}`, kind, lost, what)];
  });
}

/** Records with a number of more decimals than its field keeps now: it would be read cut short. */
export function strayValues(
  was: C,
  now: C,
  records: ReadonlyArray<Rec>,
  that: string = THAT,
): ReadonlyArray<Unfit> {
  const live = records.filter((rec) => was.kinds[rec.kind] !== undefined && !rec.undone);
  return [...Map.groupBy(live, (rec) => rec.kind)].flatMap(([kind, all]) =>
    Object.values(now.kinds[kind]!.fields).flatMap((field) => {
      const { name } = field;
      const stray = all.filter((rec) => isCutShort(field, rec));
      if (stray.length === 0) return [];
      const what = (one: boolean) =>
        `${one ? "has" : "have"} ${fieldWord(now.def, kind, name)} with more decimals than ${that} keeps`;
      return [said(now, `kinds.${kind}.fields.${name}`, kind, stray, what)];
    }),
  );
}

/** Records, reversed ones too, with a number that no longer fits once its field keeps more decimals. */
export function outgrown(
  was: C,
  now: C,
  records: ReadonlyArray<Rec>,
  /** Kept elsewhere by then, where it was no smaller. */
  isMoved: (kind: string, name: string) => boolean,
): ReadonlyArray<Unfit> {
  return [...Map.groupBy(records, (rec) => rec.kind)].flatMap(([kind, all]) =>
    Object.entries(was.kinds[kind]!.fields).flatMap(([name, { ty }]) => {
      const next = now.kinds[kind]?.fields[name]?.ty;
      if (next === undefined || next.t !== ty.t || placesOf(next) <= placesOf(ty)) return [];
      if (isMoved(kind, name)) return [];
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

/**
 * Kinds with something a record can hold and the new definition can't: only their records have to be
 * read to find one. A stage, choice or field that is added, and any change of words, loses nothing.
 */
export const kindsAtRisk = (was: C, now: C, back?: number): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const name of new Set([...Object.keys(was.kinds), ...Object.keys(now.kinds)])) {
    const [before, after] = [was.kinds[name], now.kinds[name]];
    const loses =
      before === undefined ||
      after === undefined ||
      !!before.d.posted !== !!after.d.posted ||
      before.stages.some((stage) => !after.stages.includes(stage)) ||
      Object.values(before.fields).some(({ name: field, ty }) => {
        const next = after.fields[field]?.ty;
        if (next === undefined) return back !== undefined;
        if (ty.t === "choice" && next.t === "choice") {
          const { of } = next;
          return ty.of.some((one) => !of.includes(one));
        }
        return JSON.stringify(ty) !== JSON.stringify(next);
      });
    if (loses) out.add(name);
  }
  return out;
};

/** A rule with every value it goes by written out. */
const rulesOf = (c: C) => {
  const out = new Map<string, { readonly text: string; readonly check: Check }>();
  for (const check of checksOf(c).all) {
    const k = c.kinds[check.kind]!;
    const own = check.compares
      ? [k.unique, k.apart].flatMap((one) =>
          one ? [one.where, ...("from" in one ? [one.from, one.to] : [])] : [],
        )
      : k.rules.flatMap((rule) => (rule.name === check.name ? [rule.node] : []));
    const parts: Array<unknown> = check.compares
      ? [
          k.unique?.fields,
          k.apart?.by,
          Object.values(k.fields).map((one) => [one.name, one.ty, one.until]),
        ]
      : [];
    const seen = new Set<string>();
    const follow = (node: Node | undefined) => {
      if (node === undefined) return;
      parts.push(node);
      walk(node, (one) => {
        const at = "kind" in one ? one.kind : "to" in one ? one.to : undefined;
        if (typeof at === "string") parts.push(c.kinds[at]?.cur);
        if (one.op !== "value" || seen.has(`${one.kind}.${one.name}`)) return;
        seen.add(`${one.kind}.${one.name}`);
        follow(c.kinds[one.kind]!.values[one.name]!.node);
      });
    };
    for (const node of own) follow(node);
    out.set(`${check.kind}.${check.name}`, { text: JSON.stringify(parts), check });
  }
  return out;
};
/** Every kind a rule reads. */
const readBy = (check: Check): ReadonlySet<string> =>
  new Set([
    check.kind,
    ...check.reads.flatMap(({ kind, steps }) => [
      ...(kind ? [kind] : []),
      ...steps.map((step) => ("up" in step ? step.to : "down" in step ? step.down : step.all)),
    ]),
  ]);
/**
 * Rules that ask something new, and every kind they or what they replace read. A rule that asks what
 * it always did is kept by every record that kept it, so nothing is read for it, unless it reads a
 * kind whose records hold something else by then.
 */
export const rulesToAsk = (was: C, now: C, apart: ReadonlySet<string>) => {
  const before = rulesOf(was);
  const rules = new Set<string>();
  const kinds = new Set<string>();
  for (const [name, { text, check }] of rulesOf(now)) {
    const had = before.get(name);
    const reads = readBy(check);
    if (had?.text === text && apart.isDisjointFrom(reads)) continue;
    rules.add(name);
    for (const kind of [...reads, ...(had ? readBy(had.check) : [])]) kinds.add(kind);
  }
  return { rules, kinds };
};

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
function broken(c: C, state: State, skip: (kind: string) => boolean, rules: ReadonlySet<string>) {
  const x = cx(c, state);
  const out = new Map<
    string,
    { readonly say: string; readonly kind: string; readonly at: string; readonly recs: Rec[] }
  >();
  for (const check of checksOf(c).all) {
    if (!rules.has(`${check.kind}.${check.name}`)) continue;
    // Comparing every record with every other is only worth it when what is compared has changed.
    if (check.compares && skip(check.kind)) continue;
    const recs = (state.by[check.kind] ?? []).filter((rec) => !rec.undone && check.bad(x, rec));
    if (recs.length === 0) continue;
    const at = `kinds.${check.kind}.${check.place}`;
    out.set(at, { say: check.say, kind: check.kind, at, recs });
  }
  return out;
}

/** Records that keep the live rules and would break the new ones. */
export function brokenRules(
  was: { readonly c: C; readonly state: State },
  now: { readonly c: C; readonly state: State },
  /** Those `rulesToAsk` names. */
  rules: ReadonlySet<string>,
  /** Kinds whose records hold something else by then. */
  apart: ReadonlySet<string>,
  that: string = THAT,
): ReadonlyArray<Unfit> {
  const same = (kind: string) =>
    !apart.has(kind) &&
    was.c.kinds[kind] !== undefined &&
    clashes(was.c, kind) === clashes(now.c, kind);
  const found = [...broken(now.c, now.state, same, rules).values()];
  if (found.length === 0) return [];
  const before = broken(was.c, was.state, same, rules);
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
        (one) => `${one ? "breaks" : "break"} a rule of ${that}, “${say}”`,
      ),
    ];
  });
}
