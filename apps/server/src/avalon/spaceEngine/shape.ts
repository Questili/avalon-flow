// The shape of a definition: which keys may be where and what each holds. Checked before anything reads it,
// so a slip such as `onlyif` is reported instead of being quietly left out.
import { AVALON_ENGINE_ICONS } from "@t3tools/contracts/avalonEngineIcon";

import { near, Problem } from "./parse.ts";

type Shape =
  | "text"
  | "flag"
  | "number"
  | "formula"
  | "names"
  | "options"
  /** Names people chose, each holding the same; `beside` are our own words among them. */
  | { map: Shape; beside?: Record<string, Shape> }
  | { list: Shape }
  | { keys: Record<string, Shape>; need?: string[] }
  | { either: Shape[]; say: string }
  | { oneOf: readonly string[] };
const isMap = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const isPlain = (x: unknown) => ["string", "number", "boolean"].includes(typeof x);

const WORDS: Shape = { either: ["text", { map: "text" }], say: "a label, or one per language" };
/** A field's own, with what its choices are called. */
const FIELD_WORDS: Shape = {
  either: ["text", { map: "text", beside: { options: { map: "text" } } }],
  say: "a label, or one per language, with `options` for its choices",
};
const TEST: Shape = {
  keys: { say: "text", is: "formula", tell: "flag" },
  need: ["say", "is"],
};
const ONLY_IF: Shape = { either: [TEST, { map: TEST }], say: "`say` and `is`, or named ones" };
const CLOSES: Shape = {
  keys: {
    of: { map: "text" },
    from: "text",
    to: "text",
    say: "text",
    tell: "flag",
    still: { map: "names" },
    live: "names",
  },
  need: ["of", "say"],
};
const WAIT: Shape = {
  keys: { on: "text", by: "text", ask_on: "formula", while: "formula", say: "text" },
  need: ["on"],
};
const FIELD: Shape = {
  keys: {
    type: "text",
    words: FIELD_WORDS,
    need: "flag",
    need_at: "names",
    auto: "flag",
    tell: "flag",
    who_set: "text",
    start: "formula",
    suggest: "formula",
    of: "options",
    to: "text",
    part: "flag",
    many: "flag",
    time: "flag",
    long: "flag",
    agents: "flag",
    tap: "flag",
    signed: "flag",
    unit: "text",
    places: "number",
    as: "text",
    lasts: "formula",
    until: "text",
    applies: { map: "names" },
    currency: "text",
    pattern: "text",
    at: "text",
    print: "text",
  },
  need: ["type"],
};
const MAKES: Shape = {
  keys: {
    kind: "text",
    link: "text",
    once: "flag",
    with: { map: "formula" },
    each: { map: "text" },
    where: "formula",
    parts: {
      keys: { from: "text", to: "text", where: "formula", with: { map: "formula" } },
      need: ["from", "to", "with"],
    },
  },
  need: ["kind"],
};
const MOVE: Shape = {
  keys: {
    from: "names",
    to: "text",
    asks: "names",
    offers: "names",
    clears: "names",
    sets: { map: "formula" },
    makes: MAKES,
    tap: "flag",
    on: "text",
    words: WORDS,
    only_if: ONLY_IF,
  },
  need: ["from", "to"],
};
/** A formula, or a formula with its name, what it counts in and when its answer means late. */
const WORKED: Shape = {
  either: [
    "formula",
    {
      keys: {
        is: "formula",
        unit: "text",
        words: WORDS,
        late: { either: ["flag", "names"], say: "true, or the choices that mean late" },
      },
      need: ["is"],
    },
  ],
  say: "a formula, or `is` with `words`, `unit` or `late`",
};
const lineKeys = { show: "text", words: WORDS, called: "text", as: "text" } as const;
const lines = (more: Record<string, Shape> = {}): Shape => ({
  list: {
    either: ["text", { keys: { ...lineKeys, ...more }, need: ["show"] }],
    say: "a name, or `show` with what is said beside it",
  },
});
const TOTAL = { at: "text", less: "flag", big: "flag" } as const;
const TOTALS: Shape = {
  list: {
    either: [
      "text",
      { keys: { ...lineKeys, ...TOTAL }, need: ["show"] },
      {
        keys: { each: "text", by: "text", show: lines(TOTAL), none: lines(TOTAL) },
        need: ["each", "by", "show"],
      },
    ],
    say: "a name, `show` with what is said beside it, or `each` list with `by` and `show`",
  },
};
const PRINT: Shape = {
  keys: {
    words: WORDS,
    heading: "text",
    stamps: { map: WORDS },
    to: { keys: { words: WORDS, name: "text", show: lines() }, need: ["name"] },
    dates: lines(),
    facts: lines(),
    lists: {
      map: {
        keys: { list: "text", words: WORDS, show: lines(), sort: "text", none: { map: "text" } },
        need: ["list", "show"],
      },
    },
    totals: TOTALS,
    in_words: lines(),
    notes: lines(),
    company: "names",
    foot: WORDS,
  },
};
const KIND: { keys: Record<string, Shape> } = {
  keys: {
    title: { either: ["text", "names"], say: "a name, or two in a list" },
    words: { map: WORDS },
    posted: "flag",
    currency: "text",
    follows: { either: ["text", "names"], say: "a link, or a list of them" },
    fields: { map: FIELD },
    stages: {
      map: { keys: { locks: "flag", like: "text", words: WORDS, always: ONLY_IF, closes: CLOSES } },
    },
    moves: { map: MOVE },
    asks: "names",
    tick: "text",
    values: { map: WORKED },
    rules: { map: TEST },
    only_if: ONLY_IF,
    unique: {
      either: [
        "names",
        {
          keys: {
            fields: "names",
            where: "formula",
            say: "text",
            tell: "flag",
            takes_over: { map: "formula" },
          },
          need: ["fields"],
        },
      ],
      say: "a list of fields, or `fields`, `where`, `say` and `takes_over`",
    },
    apart: {
      keys: {
        by: "names",
        each: "names",
        from: "formula",
        to: "formula",
        where: "formula",
        say: "text",
        tell: "flag",
      },
      need: ["from", "to"],
    },
    same: {
      either: [
        "names",
        { keys: { fields: "names", where: "formula", say: "text" }, need: ["fields"] },
      ],
      say: "a list of fields, or `fields`, `where` and `say`",
    },
    done: "formula",
    waits: { either: [WAIT, { map: WAIT }], say: "`on` and `by`, or named ones" },
    repeats: {
      either: [
        "text",
        {
          keys: { on: "text", every: "text", when: "formula", roll: "flag" },
          need: ["on", "every"],
        },
      ],
      say: "`on`, `every`, and optional `when`",
    },
    prints: {
      either: ["names", { map: PRINT }],
      say: "a list of names, or each with what it holds",
    },
    takes: { map: { map: "text" } },
  },
};
/** `instead_of` and any `as` are still read here: what is live may say them. `build/retired.ts` refuses new ones. */
const BLOCK: Shape = {
  keys: {
    list: "text",
    where: "formula",
    show: "names",
    as: { either: ["text", "names"], say: "a view, or a list of them" },
    by: "text",
    on: "text",
    sort: "text",
    total: "text",
    figures: "names",
    buttons: "names",
    record: "names",
    lead: "names",
    instead_of: "text",
    words: WORDS,
  },
};
const STEP_KEYS: Record<string, Shape> = {
  add: "text",
  edit: "text",
  move: "text",
  reverse: "text",
  as: "text",
  by: "text",
  with: { keys: {} },
  notSameAs: "names",
  expect: { keys: {} },
  because: "text",
};
const ONE_STEP: Shape = { keys: STEP_KEYS };
const TOGETHER: Shape = { list: ONE_STEP };
const STEP: Shape = {
  keys: {
    ...STEP_KEYS,
    day: "text",
    who: "text",
    together: TOGETHER,
    refuse: { keys: { ...STEP_KEYS, together: TOGETHER } },
    ask: { keys: { ...STEP_KEYS, together: TOGETHER } },
  },
};
const AUTOMATION: Shape = {
  keys: {
    when: {
      keys: {
        added: "text",
        given: "text",
        moved: "text",
        to: "text",
        late: "text",
        by: "number",
        due: "text",
        within: "number",
        wait: "text",
        figure: "text",
        above: "number",
        below: "number",
        in: "text",
      },
    },
    tell: { either: ["text", "names"], say: "`me`, a role or a person's field, or a list of them" },
    say: "text",
    agent: "text",
    needs: "names",
  },
  need: ["when"],
};
const GRANT: Shape = {
  keys: {
    see: "formula",
    show: { either: ["text", "names"], say: "`all`, or a list of names" },
    hides: "names",
    in_full: "names",
    fixed: "names",
    do: "names",
  },
  need: ["see"],
};
const DEF: Shape = {
  keys: {
    space: "text",
    name: "text",
    icon: { oneOf: AVALON_ENGINE_ICONS },
    holds: "names",
    uses: { map: KIND }, // What it may not add is refused by name in company.ts.
    kinds: { map: KIND },
    figures: { map: WORKED },
    roles: {
      map: {
        beside: { also: "names" },
        map: { either: [GRANT, { list: GRANT }], say: "what they see and do, or a list of those" },
      },
    },
    screens: { map: { map: { either: ["text", BLOCK], say: "a block" } } },
    automations: { map: AUTOMATION },
    examples: {
      list: {
        keys: {
          say: "text",
          today: "text",
          me: "text",
          people: { map: { either: ["text", "names"], say: "a role, or a list of them" } },
          company: { keys: {} },
          steps: { list: STEP },
        },
        need: ["say", "today", "steps"],
      },
    },
  },
  need: ["space", "name"],
};
const SAYS: Record<string, string> = {
  text: "This needs words.",
  flag: "This is true or false.",
  number: "This needs a number.",
  formula: "This needs a formula.",
  names: "This needs a list, such as [a, b].",
  options: "This needs a list, such as [a, b].",
};
const fits = (x: unknown, shape: string) => {
  if (shape === "text") return typeof x === "string" && !!x;
  if (shape === "flag") return typeof x === "boolean";
  if (shape === "number") return typeof x === "number";
  if (shape === "formula") return isPlain(x) && x !== "";
  return (
    Array.isArray(x) && x.every((v) => (shape === "names" ? typeof v === "string" : isPlain(v)))
  );
};

function look(x: unknown, shape: Shape, place: string, out: Problem[]): void {
  const say = (text: string, close: string[] = []) =>
    void out.push(new Problem(place, text, close));
  const under = (k: string) => (place && !place.endsWith(": ") ? `${place}.${k}` : `${place}${k}`);
  if (typeof shape === "string") {
    if (!fits(x, shape)) say(SAYS[shape]!);
    return;
  }
  if ("oneOf" in shape) {
    if (typeof x !== "string") return say(`This needs one of: ${shape.oneOf.join(", ")}.`);
    if (!shape.oneOf.includes(x)) say(`There is no "${x}" here.`, near(x, [...shape.oneOf]));
    return;
  }
  if ("either" in shape) {
    // The attempt that got furthest in explains the slip best.
    const tries = shape.either.map((s) => {
      const found: Problem[] = [];
      look(x, s, place, found);
      return found;
    });
    if (tries.some((t) => !t.length)) return;
    const maps = tries.filter((_, i) => {
      const one = shape.either[i]!;
      return isMap(x) && typeof one === "object" && ("keys" in one || "map" in one);
    });
    const deep = maps.length === 1 ? maps[0] : tries.find((t) => t.some((p) => p.place !== place));
    return void (deep && !isPlain(x) ? out.push(...deep) : say(`This needs ${shape.say}.`));
  }
  if ("list" in shape) {
    if (!Array.isArray(x)) return say(SAYS.names!);
    return x.forEach((v, i) => look(v, shape.list, under(String(i + 1)), out));
  }
  if ("keys" in shape && x === null && !shape.need) return;
  if (!isMap(x)) return say("This needs names with values under it.");
  if ("map" in shape) {
    for (const [k, v] of Object.entries(x))
      if (shape.beside && Object.hasOwn(shape.beside, k)) look(v, shape.beside[k]!, under(k), out);
      else if (!(v === null && typeof shape.map === "object" && !("need" in shape.map)))
        look(v, shape.map, under(k), out);
    return;
  }
  const known = Object.keys(shape.keys);
  if (!known.length) return; // Anything goes: names are looked up when the story is played.
  const written = Object.entries(x);
  const isStray = (at: number) =>
    written[at]?.[1] === null && !Object.hasOwn(shape.keys, written[at][0]);
  for (const [i, [k, v]] of written.entries()) {
    const inner = shape.keys[k];
    const [before, words] = written[i - 1] ?? [];
    if (isStray(i) && isStray(i - 1)) continue;
    // In {...} a comma ends the words, and what follows it is read as a name of its own.
    if (isStray(i) && typeof words === "string") {
      let end = i;
      while (isStray(end)) end++;
      const whole = [words, ...written.slice(i, end).map(([name]) => name)].join(", ");
      say(
        `"${k}" stands alone here, because a comma ended the words of \`${before}\` before it. Put them in quotes: ${before}: "${whole}".`,
      );
    } else if (!Object.hasOwn(shape.keys, k) || !inner)
      say(`There is nothing called "${k}" here.`, near(k, known));
    else look(v, inner, under(k), out);
  }
  for (const k of shape.need ?? [])
    if (!(k in x))
      say(
        k === "see"
          ? 'Say which ones they open: `see: all`, or a test such as `see: "holder = me"`.'
          : `This needs \`${k}\`.`,
      );
}
/** What is wrong with how a definition is written, before any name in it is looked up. */
export const shapeProblems = (def: unknown, alone: boolean): Problem[] => {
  const out: Problem[] = [];
  const space = isMap(def) && typeof def.space === "string" ? def.space : "This Space";
  look(def, DEF, alone ? "" : `${space}: `, out);
  return out;
};
