// behaviour.ts: a definition without what no search can tell apart, so an answer already found can stand for it.
// oxlint-disable effecttsgo/node-builtin-import -- names a set of Spaces by what they do.
import * as NodeCrypto from "node:crypto";

import type { C, CKind, Def, FieldDef, KindDef, Node, Worked } from "../lang.ts";
import { walk } from "../lang.ts";
import { isCounted, isOurs, numberFields, patternOf, rewritten } from "../serials.ts";
import { kindWords, partLabel, stageLabel } from "../service/words.ts";
import { allReads } from "../sight.ts";
import type { Read } from "./read.ts";

const isMap = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isNode = (x: unknown): x is Node => isMap(x) && "op" in x && "ty" in x;
const each = <A, B>(some: Record<string, A> | undefined, f: (one: A, name: string) => B) =>
  some && Object.fromEntries(Object.entries(some).map(([name, one]) => [name, f(one, name)]));
const without = <A extends object>(of: A, ...names: ReadonlyArray<string>) =>
  isMap(of) ? Object.fromEntries(Object.entries(of).filter(([name]) => !names.includes(name))) : of;

/** Every formula written on a part of a company, each whole. */
const formulasIn = (part: unknown, seen = new Set<unknown>()): ReadonlyArray<Node> => {
  if (typeof part !== "object" || part === null || seen.has(part)) return [];
  seen.add(part);
  if (isNode(part)) return [part];
  return Object.values(part).flatMap((one) => formulasIn(one, seen));
};
const isText = (n: Node | undefined) => n?.ty.t === "text" || n?.ty.t === "texts";
/** Whether what a text says decides anything in this formula, rather than only whether there is one. */
const weighsText = (n: Node) => {
  let found = false;
  walk(n, (m) => {
    if (m.op === "cmp" || m.op === "has") found ||= isText(m.a) || isText(m.b);
    else if (m.op === "in" || m.op === "state_of" || m.op === "days_in") found ||= isText(m.a);
    else if (m.op === "agg")
      found ||= isText(m.item) || isText(m.by) || isText(m.alsoBy) || isText(m.on);
  });
  return found;
};
const readsNumber = (c: C, n: Node, kind: string) =>
  allReads(c, n, kind).some((read) => c.kinds[read.kind]?.fields[read.name]?.d.type === "serial");

/** Whether anything but its reader makes something of what a number of the app's says. */
const numbersMatter = (c: C): boolean => {
  const isWeighed = (part: unknown, kind: string) =>
    formulasIn(part).some((n) => weighsText(n) && readsNumber(c, n, kind));
  const isKept = (part: unknown, kind: string) =>
    formulasIn(part).some((n) => isText(n) && readsNumber(c, n, kind));
  const isCompared = (k: CKind) => {
    const names = [k.unique?.fields, k.same?.fields, k.apart?.by].flat(3);
    return numberFields(k).some(({ name }) => names.includes(name));
  };
  return (
    isWeighed(c.figures, "") ||
    c.lists.some((list) => isWeighed(list.where, list.kind)) ||
    Object.values(c.roles).some((grants) =>
      Object.entries(grants).some(([kind, some]) => isWeighed(some, kind)),
    ) ||
    Object.values(c.kinds).some(
      (k) =>
        isCompared(k) ||
        isWeighed({ ...k, d: undefined }, k.name) ||
        isKept([Object.values(k.fields), k.sets, k.makes, k.unique?.takesOver], k.name),
    )
  );
};

const PLACE = /\{[^}]*\}/g;
/** Letters and signs before a count that ends it: such numbers are alike and in order whatever they are. */
const PLAIN = /^[A-Za-z/._#-]{1,24}$/;
/** Numbers of every length a check comes to, in both ways a company's year is written. */
const samples = (pattern: string) =>
  ["2026", "26-27"].flatMap((year) =>
    [1, 12, 123].map((n) =>
      pattern
        .replace("{company_year}", year)
        .replace("{year}", "2026")
        .replace(/\{0+\}/, String(n)),
    ),
  );
type Numbers = {
  readonly pattern: (pattern: string) => string;
  /** A number an example expects, as which one it is of which pattern. */
  readonly text: (text: string) => string | undefined;
};
/** How the app's numbers are written, taken out: nothing when what they say could matter. */
const numbersOf = (c: C): Numbers | undefined => {
  const all = Object.values(c.kinds).flatMap((k) => numberFields(k).map(({ d }) => patternOf(d)));
  const patterns = [...new Set(all)];
  const isPlain = (pattern: string) =>
    isCounted(pattern) &&
    pattern.endsWith("0}") &&
    PLAIN.test(pattern.replace(/\{(?:year|company_year|0+)\}/g, ""));
  if (!patterns.length || !patterns.every(isPlain) || numbersMatter(c)) return undefined;
  const isMixed = patterns.some((one) =>
    patterns.some((other) => one !== other && samples(one).some((text) => isOurs(other, text))),
  );
  if (isMixed) return undefined;
  const plain = new Map(
    patterns.map((pattern, i) => {
      const places = [...pattern.matchAll(PLACE)].map(([place]) => place);
      const between = pattern.split(PLACE).map((text) => (text === "" ? "" : "~"));
      const shape = between.map((text, at) => `${text}${places[at] ?? ""}`).join("");
      return [pattern, `~number${i}~${shape}`];
    }),
  );
  return {
    pattern: (pattern) => plain.get(pattern) ?? pattern,
    text: (text) => {
      const own = patterns.find((pattern) => rewritten(pattern, pattern, text) === text);
      return own === undefined ? undefined : rewritten(own, plain.get(own)!, text);
    },
  };
};
/** Every text there is, and every one written inside a formula. */
const textsIn = (part: unknown): ReadonlyArray<string> => {
  if (typeof part === "string")
    return [part, ...[...part.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2] ?? "")];
  return typeof part === "object" && part !== null
    ? Object.entries(part).flatMap(([name, one]) => [name, ...textsIn(one)])
    : [];
};

const saysOf = (c: C) =>
  Object.values(c.kinds).flatMap((k) => [
    ...[...k.rules, ...Object.values(k.only).flat(), ...k.closings.map((one) => one.rule)].map(
      (rule) => rule.say,
    ),
    ...[k.unique, k.same, k.apart].flatMap((one) => one?.say ?? []),
  ]);
/** A refusal its author worded as the app words its own. */
const LIKE_OURS =
  /^fill in .* first\.$|^your role doesn.t let you|where nothing can be changed\.$/i;
/** One request can be about this kind and those its moves make, and theirs in turn. */
const madeWith = (c: C, k: CKind): ReadonlyArray<CKind> => {
  const all = new Set([k]);
  // A set grows while it is read.
  for (const one of all)
    for (const { kind, parts } of Object.values(one.makes))
      for (const name of [kind, parts?.to])
        if (name !== undefined && c.kinds[name]) all.add(c.kinds[name]);
  return [...all];
};
/**
 * A refusal can name a field, or a kind and its step, and what a role is told is held beside what it
 * would be told without the hidden records. Two that read alike pass for one. So it stays known which
 * labels that could meet there are the same, though not what they are.
 */
const labelsOf = (c: C) => {
  const kinds = Object.values(c.kinds);
  const isWorded = saysOf(c).some((say) => LIKE_OURS.test(say));
  const alike = (labels: ReadonlyArray<string>) => {
    const lower = labels.map((text) => text.toLowerCase());
    return isWorded
      ? labels
      : labels.map((text, i) => [labels.indexOf(text), lower.indexOf(lower[i]!)]);
  };
  const fieldsOf = (k: CKind) => Object.keys(k.fields).map((name) => partLabel(k, name));
  const asked = (k: CKind) => {
    const byMoves = new Set(Object.values(k.d.moves ?? {}).flatMap((move) => move.asks ?? []));
    return Object.values(k.fields).flatMap(({ name, d }) =>
      d.need || d.need_at || d.part || byMoves.has(name) ? [partLabel(k, name)] : [],
    );
  };
  return [
    ...kinds.map((k) => [alike(fieldsOf(k)), alike(madeWith(c, k).flatMap(asked))]),
    alike(
      kinds.flatMap((k) =>
        k.stages
          .filter((stage) => k.d.stages?.[stage]?.locks)
          .map((stage) => `${kindWords(k.name, k.d as never).one}\n${stageLabel(k, stage)}`),
      ),
    ),
  ];
};

const plainWorked = (worked: Worked) => {
  if (typeof worked !== "object") return worked;
  const { words: _words, ...rest } = worked;
  return Object.keys(rest).length === 1 ? rest.is : rest;
};
const plainKind = (kind: KindDef, numbers: Numbers | undefined) => {
  const field = (of: FieldDef) => ({
    ...without(of, "words"),
    ...(of.type === "serial" ? { pattern: numbers?.pattern(patternOf(of)) ?? patternOf(of) } : {}),
  });
  const isOne = typeof kind.waits?.on === "string";
  return {
    ...without(kind, "words"),
    ...(kind.prints && {
      prints: Array.isArray(kind.prints) ? kind.prints : Object.keys(kind.prints),
    }),
    fields: each(kind.fields, field),
    ...(kind.stages && { stages: each(kind.stages, (stage) => without(stage, "words")) }),
    ...(kind.moves && { moves: each(kind.moves, (move) => without(move, "words")) }),
    ...(kind.values && { values: each(kind.values, plainWorked) }),
    ...(kind.waits && {
      waits: isOne
        ? without(kind.waits, "say")
        : each(kind.waits as Record<string, object>, (wait) => without(wait, "say")),
    }),
  };
};
/** An example without what it is called or who holds which role in it, which no search asks. A number of the app's is left to say which one it is. */
const plainExample = (
  example: NonNullable<Def["examples"]>[number],
  numbers: Numbers | undefined,
) => ({
  ...without(example, "say", "people"),
  steps: example.steps.map((step) =>
    isMap(step.expect)
      ? {
          ...step,
          expect: each(step.expect, (want) =>
            typeof want === "string" ? (numbers?.text(want) ?? want) : want,
          ),
        }
      : step,
  ),
});
const plainDef = (def: Def, numbers: Numbers | undefined) => ({
  ...without(def, "name", "icon"),
  kinds: each(def.kinds, (kind) => plainKind(kind, numbers)),
  ...(def.uses && {
    uses: each(def.uses, (more) => more && plainKind(more as KindDef, numbers)),
  }),
  ...(def.figures && { figures: each(def.figures, plainWorked) }),
  ...(def.examples && { examples: def.examples.map((one) => plainExample(one, numbers)) }),
});

const nameOf = (what: unknown) =>
  NodeCrypto.createHash("sha256")
    // JSON writes a number it can't hold as nothing, and nothing is something else.
    .update(
      JSON.stringify(what, (_, one: unknown) =>
        typeof one === "number" && !Number.isFinite(one) ? `~${one}` : one,
      ),
    )
    .digest("hex")
    .slice(0, 32);

/**
 * Two sets of Spaces with the same key do the same in every world the checker can build. Left out: what
 * kinds, steps, fields, values, figures and the Space are called, its icon, what a wait and an example
 * say, what a printed page holds, and the letters of a number's pattern. Any other difference gives another key.
 */
export const behaviourOf = ({ c, defs }: Pick<Read, "c" | "defs">): string => {
  const all = [defs].flat() as ReadonlyArray<Def>;
  const labels = labelsOf(c);
  const plain = (numbers: Numbers | undefined) => all.map((def) => plainDef(def, numbers));
  const numbers = numbersOf(c);
  const bare = plain(numbers);
  // A text that only looks like one of those numbers could be told from it, or not, by its letters.
  const isMistakable = numbers !== undefined && textsIn(bare).some((text) => numbers.text(text));
  return nameOf([isMistakable ? plain(undefined) : bare, labels]);
};
export const joinedKey = (...parts: ReadonlyArray<unknown>) => nameOf(parts);
