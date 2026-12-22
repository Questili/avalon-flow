// oxlint-disable-next-line effecttsgo/node-builtin-import -- compares two plain trees; no service involved.
import { isDeepStrictEqual } from "node:util";

import type { KinEngineProblemLine } from "@t3tools/contracts";
import { isMap, isSeq, parse, parseDocument, stringify } from "yaml";

import type { Def } from "../lang.ts";
import { yaml as engineYaml } from "../yaml.ts";

export type ProblemLine = typeof KinEngineProblemLine.Type;
export const problem = (
  place: string,
  say: string,
  fits: ReadonlyArray<string> = [],
): ProblemLine => ({ place, say, fits: fits.slice(0, 6) });

type Tree = Readonly<Record<string, unknown>>;
export const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const treeOf = (value: unknown): Tree => (isTree(value) ? value : {});

const WORDS = {
  space: "space name uses kinds figures roles screens examples",
  kind: "title words only_if follows posted currency fields stages moves values rules unique same apart done waits repeats prints",
  field:
    "type words as places need start of to part many time unit signed lasts currency pattern at agents long",
  move: "from to asks tap on words only_if",
  grant: "see show do",
} as const;

/** A misspelt word would otherwise be ignored without a sound. */
const strangers = (part: Tree, which: keyof typeof WORDS, place: string): ReadonlyArray<ProblemLine> => {
  const known = WORDS[which].split(" ");
  return Object.keys(part)
    .filter((word) => !known.includes(word))
    .map((word) =>
      problem(
        place === "" ? word : `${place}.${word}`,
        `"${word}" isn't a word the language has here.`,
        known.toSorted(
          (a, b) => Number(b.startsWith(word.slice(0, 3))) - Number(a.startsWith(word.slice(0, 3))),
        ),
      ),
    );
};

/** Finds parts of the wrong shape, so the compiler only ever meets parts it can read. */
function shapeProblems(def: Tree, space: string): ProblemLine[] {
  const out: ProblemLine[] = [];
  const map = (value: unknown, place: string, fit: string): ReadonlyArray<[string, unknown]> => {
    if (value === undefined || value === null) return [];
    if (isTree(value)) return Object.entries(value);
    out.push(problem(place, "This must be a set of names, each with its own part.", [fit]));
    return [];
  };
  const text = (value: unknown, place: string, fit: string) => {
    if (typeof value !== "string" && typeof value !== "number")
      out.push(problem(place, "This must be a formula in quotes.", [fit]));
  };
  out.push(...strangers(def, "space", ""));
  if (def.space !== space)
    out.push(problem("space", `This draft is for the Space "${space}".`, [`space: ${space}`]));
  if (typeof def.name !== "string" || !def.name.trim())
    out.push(problem("name", "Give the Space a name people will read.", ["name: Equipment"]));
  if (!isTree(def.kinds) && !isTree(def.uses))
    out.push(
      problem("kinds", "Say what records this Space keeps.", [
        "kinds: {loans: {title: item, fields: {item: {type: text, need: true}}}}",
      ]),
    );
  for (const [name, kind] of map(def.kinds, "kinds", "kinds: {loans: {...}}")) {
    const at = `kinds.${name}`;
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(name))
      out.push(
        problem(at, "Names use small letters, digits and _, and start with a letter.", [
          name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
        ]),
      );
    if (!isTree(kind)) {
      out.push(problem(at, "A kind needs its fields.", ["{title: item, fields: {...}}"]));
      continue;
    }
    out.push(...strangers(kind, "kind", at));
    if (!isTree(kind.fields))
      out.push(
        problem(`${at}.fields`, "A kind needs at least one field.", [
          "fields: {item: {type: text, need: true}}",
        ]),
      );
    for (const [field, value] of map(kind.fields, `${at}.fields`, "item: {type: text}"))
      if (!isTree(value) || typeof value.type !== "string")
        out.push(problem(`${at}.fields.${field}`, "A field needs a type.", ["{type: text}"]));
      else out.push(...strangers(value, "field", `${at}.fields.${field}`));
    for (const [value, formula] of map(kind.values, `${at}.values`, 'late: "due < today"'))
      text(formula, `${at}.values.${value}`, '"count(steps)"');
    for (const [rule, value] of map(kind.rules, `${at}.rules`, 'fits: {say: "...", is: "..."}'))
      if (!isTree(value) || typeof value.say !== "string" || typeof value.is !== "string")
        out.push(
          problem(`${at}.rules.${rule}`, "A rule says its refusal and its test.", [
            '{say: "It comes back after it goes out.", is: "back >= out"}',
          ]),
        );
    for (const [stage, value] of map(kind.stages, `${at}.stages`, "stages: {open: {}, done: {}}"))
      if (value !== null && !isTree(value))
        out.push(problem(`${at}.stages.${stage}`, "A stage is {} or {locks: true}.", ["{}"]));
    for (const [move, value] of map(kind.moves, `${at}.moves`, "finish: {from: [open], to: done}"))
      if (!isTree(value) || !Array.isArray(value.from) || typeof value.to !== "string")
        out.push(
          problem(`${at}.moves.${move}`, "A move says where it goes from and to.", [
            "{from: [open], to: done}",
          ]),
        );
      else out.push(...strangers(value, "move", `${at}.moves.${move}`));
  }
  for (const [name, formula] of map(def.figures, "figures", 'open: "count(loans)"'))
    text(formula, `figures.${name}`, '"count(loans)"');
  for (const [role, grants] of map(def.roles, "roles", "team: {loans: {see: all}}"))
    for (const [kind, grant] of map(grants, `roles.${role}`, "loans: {see: all, do: [add]}"))
      if (!isTree(grant) || typeof grant.see !== "string")
        out.push(
          problem(`roles.${role}.${kind}`, "Say which records this role sees.", [
            "{see: all}",
            '{see: "holder = me"}',
          ]),
        );
      else out.push(...strangers(grant, "grant", `roles.${role}.${kind}`));
  for (const [screen, blocks] of map(def.screens, "screens", "home: {all: {list: loans}}"))
    map(blocks, `screens.${screen}`, "all: {list: loans}");
  if (def.examples !== undefined && !Array.isArray(def.examples))
    out.push(problem("examples", "Examples are a list.", ["- {say: ..., today: ..., steps: []}"]));
  for (const [index, example] of (Array.isArray(def.examples) ? def.examples : []).entries())
    if (
      !isTree(example) ||
      typeof example.say !== "string" ||
      typeof example.today !== "string" ||
      !Array.isArray(example.steps)
    )
      out.push(
        problem(`examples.${index}`, "An example says what happens, on which day, in steps.", [
          "{say: A camera goes out and comes back., today: 2026-12-22, steps: [...]}",
        ]),
      );
  return out;
}

export type ReadBody =
  | { readonly def: Def; readonly problems: readonly [] }
  | { readonly def?: undefined; readonly problems: ReadonlyArray<ProblemLine> };

export function readBody(space: string, body: string): ReadBody {
  const doc = parseDocument(body, { prettyErrors: true });
  if (doc.errors.length)
    return {
      problems: doc.errors
        .slice(0, 10)
        .map((error) =>
          problem(
            error.linePos ? `line ${error.linePos[0].line}` : "the text",
            error.message.split("\n")[0]!.replace(/ at line \d+, column \d+:?$/, "."),
            ['Put quotes around text that holds ":" or "#".'],
          ),
        ),
    };
  const def: unknown = doc.toJS();
  if (!isTree(def))
    return { problems: [problem("the text", "Start with the Space.", [`space: ${space}`])] };
  const problems = shapeProblems(def, space);
  if (problems.length) return { problems };
  return { def: { kinds: {}, ...def } as unknown as Def, problems: [] };
}

/** The engine reads a smaller YAML than people write. Text it would read differently is rewritten. */
export function settledBody(body: string): string {
  const doc = parseDocument(body);
  if (doc.errors.length) return body;
  const meant: unknown = doc.toJS();
  try {
    if (isDeepStrictEqual(engineYaml(body), meant)) return body;
  } catch {
    // The engine can't read it as written; the rewrite below says the same thing plainly.
  }
  return stringify(meant, {
    lineWidth: 0,
    defaultStringType: "QUOTE_DOUBLE",
    defaultKeyType: "PLAIN",
  });
}

export type BodyPatch = {
  readonly set?: Readonly<Record<string, unknown>>;
  readonly clear?: ReadonlyArray<string>;
};
const stepsOf = (path: string): ReadonlyArray<string | number> =>
  path.split(".").map((step) => (/^\d+$/.test(step) ? Number(step) : step));

/** Changes named parts in place, so the rest of the text and its comments stay as they were. */
export function patchBody(
  body: string,
  patch: BodyPatch,
): { readonly body: string; readonly problems: ReadonlyArray<ProblemLine> } {
  const doc = parseDocument(body);
  const problems: ProblemLine[] = [];
  if (doc.errors.length)
    return {
      body,
      problems: [problem("the text", "This draft can't be read yet. Send the whole body.")],
    };
  for (const path of patch.clear ?? []) {
    const steps = stepsOf(path);
    if (doc.hasIn(steps)) doc.deleteIn(steps);
    else {
      const parent = doc.getIn(steps.slice(0, -1));
      const there = isMap(parent) ? parent.items.map((item) => String(item.key)) : [];
      problems.push(problem(path, "There is nothing here to clear.", there));
    }
  }
  for (const [path, given] of Object.entries(patch.set ?? {})) {
    const steps = stepsOf(path);
    // A part may arrive as text, as models often write it.
    const value =
      typeof given === "string" && /^\s*[{[]/.test(given)
        ? (() => {
            try {
              return parse(given) as unknown;
            } catch {
              return given;
            }
          })()
        : given;
    try {
      for (let depth = 1; depth < steps.length; depth += 1) {
        const upTo = steps.slice(0, depth);
        const here = doc.getIn(upTo);
        if (here === undefined || here === null)
          doc.setIn(upTo, doc.createNode(typeof steps[depth] === "number" ? [] : {}));
        else if (!isMap(here) && !isSeq(here)) throw new Error("not a set of parts");
      }
      doc.setIn(steps, doc.createNode(value, { flow: steps.length > 2 }));
    } catch {
      problems.push(problem(path, "This path runs through something that has no parts."));
    }
  }
  return { body: doc.toString({ lineWidth: 0 }), problems };
}
