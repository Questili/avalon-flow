import type { AvalonEngineChangeSays } from "@t3tools/contracts/avalonEngine";

import { canLeaveAllOut, testsIn, type C, type Def } from "../lang.ts";
import { heldIn } from "../roles.ts";
import { labelOf, optionLabel } from "../service/words.ts";
import { itselfSays, REVIEW_REST } from "./can.ts";
import {
  actsWord,
  allOf,
  exists as isIn,
  gainsUnheld,
  meaningOf,
  peopleSay,
  type Access,
  type Holder,
} from "./peopleWords.ts";
import { quietSays, type GoingQuiet } from "../waits/goingQuiet.ts";
import type { CompanyPerson } from "./govern.ts";
import { isYesNo, whichOf } from "./ruleWords.ts";
import { mailSays, takesSays } from "./takesWords.ts";
import {
  capital,
  figureWord,
  fieldLabel,
  fieldWord,
  either,
  listed,
  manyOf,
  moveWord,
  oneOf,
  stageWord,
  typeOf,
  wordCount,
} from "./words.ts";

/** Losses a chat card says one by one. */
const LOSSES = 3;
/** Words that change on records a chat card says one by one. */
const RENAMES = 3;
/** What a chat card holds before it sends its reader to the draft, whose page has room for all of it. */
const LINES = 5;
const WORDS = 60;
/** Who sees what, and what they don't, may take this much of it before it is said shorter. */
const WHO = 90;
/** Names of one sort a chat card holds before it counts the rest. */
const NAMES = 6;
/** Words of what an agent is asked that a chat card holds. */
const ASKED = 12;

/**
 * Where a card with room says it: what goes, who sees or does what, what it does by itself, or what is
 * new. "rest" is folded away, so nothing that lets anyone do more, removes, sends or spends is there.
 */
type At = "goes" | "who" | "itself" | "news" | "rest";
/** One thing a line says: whole, and as it reads under the name of what it is `about`. */
type Part = { readonly say: string; readonly about?: string; readonly under?: string };
type Line = Part & {
  readonly at: At;
  /** The same for a chat card, where it is too long for one; empty when another line there says it. */
  readonly short?: string;
  /** On the chat card whatever else is left out. */
  readonly must?: boolean;
  /** What it says of each thing, where it is about several. */
  readonly parts?: ReadonlyArray<Part>;
};
const lines = (at: At, says: ReadonlyArray<string>): ReadonlyArray<Line> =>
  says.map((say) => ({ say, at }));
const must = (at: Exclude<At, "news" | "rest">, says: ReadonlyArray<string>) =>
  says.map((say): Line => ({ say, at, must: true }));
const quote = (word: string) => `“${word}”`;
/** What is said of the records of one kind, whose name stands over it on a card with room. */
const ofKind = (at: At, many: string, say: string, under = say): Line => ({
  say,
  at,
  about: capital(many),
  under,
});
/** "the stage “packed”", "the views “Out now” and “Due back”". */
const calledAll = (what: string, names: ReadonlyArray<string>) =>
  names.length ? [`the ${what}${names.length === 1 ? "" : "s"} ${listed(names.map(quote))}`] : [];
/** Names on one thing, then on the next: "Adds tag to gear, and pickup time to rentals." */
type Names = {
  readonly names: ReadonlyArray<string>;
  readonly on?: string;
  readonly about?: string;
  /** What stands for `on` under that name. */
  readonly under?: string;
};
const allNamed = (
  verb: string,
  all: ReadonlyArray<Names>,
  at: At,
  must = false,
): ReadonlyArray<Line> => {
  const some = all.filter(({ names }) => names.length > 0);
  if (some.length === 0) return [];
  const say = (most: number) => {
    const parts = some.map(({ names, on = "" }) => {
      // One more name takes no more room than saying there is one more.
      const said = names.length <= most + 1 ? names : names.slice(0, most);
      const more = names.length - said.length;
      return `${listed([...said, ...(more ? [`${more} more`] : [])])}${on}`;
    });
    return `${verb} ${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`}.`;
  };
  const parts = some.map(({ names, on = "", about, under = "" }) => ({
    say: `${verb} ${listed(names)}${on}.`,
    ...(about === undefined ? {} : { about }),
    under: `${verb} ${listed(names)}${under}.`,
  }));
  return [{ say: say(Infinity), short: say(NAMES), at, must, parts }];
};

export type NeedsLook = { readonly kind: string; readonly count: number; readonly why: string };
export type Side = {
  readonly c: C;
  readonly def: Def;
  /** Every Space there is on this side, whether or not it keeps records of its own. */
  readonly spaces: ReadonlySet<string>;
};
export const sideOf = (c: C, sources: ReadonlyArray<{ readonly space: string }>): Side => ({
  c,
  def: c.def,
  spaces: new Set(sources.map((one) => one.space)),
});
/** Whether a kind belongs to a Space that goes live with this: nobody has lost or found anything there yet. */
type IsNew = (kind: string) => boolean;
/** How a line names what the definition leaves open: the company's currency and its agent. */
export type Naming = { readonly home: string; readonly agent?: string | undefined };

const exists = (side: Side, kind: string, name: string) => isIn(side.c, kind, name);

/** Where a rule stands, what it tests, its words, and whether everyone it stops reads them. */
type RuleLine = {
  readonly at: string;
  readonly is: string;
  readonly say: string;
  readonly tell: boolean | undefined;
  /** The step or stage that asks it. One that is new itself brings its rules with it. */
  readonly part?: { readonly in: "stages" | "moves"; readonly name: string };
};
const rulesOf = (def: Def, kind: string): ReadonlyArray<RuleLine> => {
  const held = def.kinds[kind];
  if (held === undefined) return [];
  const { unique, apart } = held;
  const asked = [
    ["add", held.only_if] as const,
    ...Object.entries(held.moves ?? {}).map(([move, { only_if }]) => [move, only_if] as const),
  ];
  return [
    ...Object.entries(held.rules ?? {}).map(([name, { is, say, tell }]) => ({
      at: name,
      is,
      say,
      tell,
    })),
    ...Object.entries(held.stages ?? {}).flatMap(([stage, one]) =>
      testsIn(one?.always, "always").map(([name, { is, say, tell }]) => ({
        at: `always at ${stage} ${name}`,
        is,
        say,
        tell,
        part: { in: "stages" as const, name: stage },
      })),
    ),
    ...Object.entries(def.kinds).flatMap(([by, { stages }]) =>
      Object.entries(stages ?? {}).flatMap(([stage, one]) =>
        one?.closes?.of[kind] === undefined
          ? []
          : [
              {
                at: `closes at ${by} ${stage}`,
                is: JSON.stringify(one.closes),
                say: one.closes.say,
                tell: one.closes.tell,
              },
            ],
      ),
    ),
    ...asked.flatMap(([act, tests]) =>
      testsIn(tests, "only_if").map(([, { is, say, tell }]) => ({
        at: `only_if ${act}`,
        is,
        say,
        tell,
        ...(act === "add" ? {} : { part: { in: "moves" as const, name: act } }),
      })),
    ),
    ...(apart === undefined
      ? []
      : [
          {
            at: "apart",
            is: JSON.stringify(apart),
            say:
              apart.say ??
              `Two ${manyOf(def, kind)} with the same ${(apart.each ? either : listed)(
                (apart.by ?? apart.each ?? []).map((name) => fieldWord(def, kind, name)),
              )} can't overlap.`,
            tell: apart.tell,
          },
        ]),
    ...(unique === undefined
      ? []
      : [
          {
            at: "unique",
            is: JSON.stringify(unique),
            say:
              (!Array.isArray(unique) && unique.say) ||
              `Two ${manyOf(def, kind)} can't have the same ${listed((Array.isArray(unique) ? unique : unique.fields).map((name) => fieldWord(def, kind, name)))}.`,
            tell: !Array.isArray(unique) && unique.tell,
          },
        ]),
  ];
};
const isSameRule = (one: RuleLine, other: RuleLine) => one.at === other.at && one.is === other.is;
/** Whether a rule in another's place still looks at everything that one did, so it is no loss. */
const looksAtAll = (now: RuleLine, was: RuleLine) => {
  const words = (text: string) => new Set(text.match(/[a-z_]\w*/gi));
  return now.at === was.at && words(was.is).isSubsetOf(words(now.is));
};

/** What a record keeps, but for what only the Space itself reads: what the app fills in or works out, shown on no list. */
const isShown = (side: Side, kind: string, name: string) => {
  const field = side.def.kinds[kind]?.fields[name];
  if (field !== undefined && !field.auto) return true;
  const type = typeOf(side.c, kind, name);
  return (
    type?.t === "money" ||
    (!isYesNo(type) && side.c.lists.some((list) => list.kind === kind && list.show.includes(name)))
  );
};

/** The tabs and lists people open, as they are called; a new page's own name says it for its lists. */
const viewsOf = (side: Side, other: Side): ReadonlyArray<string> =>
  Object.entries(side.def.screens ?? {}).flatMap(([screen, blocks]) => {
    const at = screen.indexOf("__");
    if (blocks?.of !== undefined || (at >= 0 && !other.spaces.has(screen.slice(0, at)))) return [];
    const had = other.def.screens?.[screen];
    if (had === undefined) return [labelOf(at < 0 ? screen : screen.slice(at + 2), blocks ?? {})];
    return Object.entries(blocks ?? {}).flatMap(([name, block]) =>
      typeof block === "object" && block !== null && "list" in block && had?.[name] === undefined
        ? [labelOf(name, block as { readonly words?: unknown })]
        : [],
    );
  });
/** A choice's options one side has and the other doesn't, where both have the field. */
const optionsOf = (side: Side, other: Side, kind: string): ReadonlyArray<Names> =>
  Object.entries(side.def.kinds[kind]!.fields).flatMap(([name, field]) => {
    const had = other.def.kinds[kind]?.fields[name]?.of;
    const only = had === undefined ? [] : (field.of ?? []).filter((one) => !had.includes(one));
    return only.length === 0
      ? []
      : [
          {
            names: only.map((one) => quote(optionLabel(one, field))),
            on: ` in ${fieldLabel(side.def, kind, name)} on ${manyOf(side.def, kind)}`,
            about: capital(manyOf(side.def, kind)),
            under: ` in ${fieldLabel(side.def, kind, name)}`,
          },
        ];
  });

/** What people could do and no longer can, what is refused or let through now, and who hears why. */
function stopsOf(before: Side, after: Side, isNew: IsNew, opened: (kind: string) => boolean) {
  const gone: Names[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    const many = manyOf(before.def, kind);
    if (now === undefined) {
      gone.push({ names: [`all ${many}`] });
      continue;
    }
    const stages = Object.keys(was.stages ?? {})
      .filter((stage) => now.stages?.[stage] === undefined)
      .map((stage) => stageWord(before.def, kind, stage));
    const actions = Object.entries(was.moves ?? {})
      .filter(([move, { to }]) => now.moves?.[move] === undefined && now.stages?.[to])
      .map(([move]) => moveWord(before.def, kind, move));
    gone.push(
      {
        names: [
          ...calledAll("stage", stages),
          ...calledAll("action", actions),
          ...Object.keys(was.fields)
            .filter((name) => !exists(after, kind, name))
            .map((name) => fieldLabel(before.def, kind, name)),
          ...Object.keys(was.values ?? {})
            .filter((name) => !exists(after, kind, name) && isShown(before, kind, name))
            .map((name) => fieldLabel(before.def, kind, name)),
        ],
        on: ` on ${many}`,
      },
      ...optionsOf(before, after, kind),
    );
  }
  gone.push(
    { names: calledAll("view", viewsOf(before, after)) },
    {
      names: Object.keys(before.c.figures)
        .filter((name) => after.c.figures[name] === undefined)
        .map((name) => `the total ${quote(figureWord(before.c, name))}`),
    },
  );
  /** Each by its words, with what it is about. */
  const rules = new Map<string, string>();
  const dropped = new Set<string>();
  /** Same words, another test: nothing else on the card would say it. */
  const changed = new Set<string>();
  const told = new Set<string>();
  const inside = new Map<string, Line>();
  for (const kind of new Set([...Object.keys(after.def.kinds), ...Object.keys(before.def.kinds)])) {
    // Nobody kept any of a kind that is new, so its rules stop nothing people did.
    if (isNew(kind) || before.def.kinds[kind] === undefined) continue;
    const many = manyOf((after.def.kinds[kind] === undefined ? before : after).def, kind);
    const within = (say: string) => inside.set(say, ofKind("rest", many, say));
    const had = rulesOf(before.def, kind);
    const has = rulesOf(after.def, kind);
    const fresh = has.filter((one) => !had.some((was) => isSameRule(was, one)));
    const old = had.filter((one) => !has.some((now) => isSameRule(now, one)));
    for (const one of fresh) {
      const { part } = one;
      const ofNew = part && before.def.kinds[kind]?.[part.in]?.[part.name] === undefined;
      if (old.some((was) => was.say === one.say)) changed.add(one.say);
      else if (ofNew) within(`New rule: “${one.say}”`);
      else rules.set(one.say, many);
    }
    if (opened(kind))
      for (const one of has)
        if (one.tell && !had.some((was) => isSameRule(was, one) && was.tell)) told.add(one.say);
    for (const one of old) {
      if (has.some((now) => now.say === one.say)) continue;
      const { part } = one;
      // A step that is gone takes its rules with it, and is said itself.
      if (part && after.def.kinds[kind]?.[part.in]?.[part.name] === undefined) continue;
      if (after.def.kinds[kind] === undefined) continue;
      if (fresh.some((now) => looksAtAll(now, one))) within(`Rule replaced: “${one.say}”`);
      else dropped.add(one.say);
    }
  }
  const quoted = (title: string, says: Iterable<string>) => {
    const all = [...says];
    return `${all.length === 1 ? title : title.replace("this rule checks", "these rules check").replace(/rule$/, "rules")}: ${all.map(quote).join(" ")}`;
  };
  const both = [...rules.keys()].slice(0, 2);
  return {
    more: told.size
      ? [
          `Anyone stopped reads why, even about what they can't open: ${[...told].map(quote).join(" ")}`,
        ]
      : [],
    gone: [
      ...allNamed("Removes", gone, "goes", true),
      ...(dropped.size ? must("who", [quoted("Removed rule", dropped)]) : []),
    ],
    stops: [
      ...(changed.size ? must("who", [quoted("Changes what this rule checks", changed)]) : []),
      ...(rules.size
        ? [
            {
              say: quoted("New rule", rules.keys()),
              short: `${quoted("New rule", both)}${both.length < rules.size ? ` and ${rules.size - both.length} more` : ""}`,
              at: "news" as const,
              parts: [...Map.groupBy(rules, ([, many]) => many)].map(([many, some]) =>
                ofKind(
                  "news",
                  many,
                  quoted(
                    "New rule",
                    some.map(([say]) => say),
                  ),
                ),
              ),
            },
          ]
        : []),
    ],
    inside: [...inside.values()],
  };
}

/** The lists that show a detail that is new on what people have. Its own page shows every one. */
function whereOf(before: Side, after: Side, isNew: IsNew): ReadonlyArray<Line> {
  return Object.entries(after.def.kinds).flatMap(([kind, { fields }]) => {
    if (isNew(kind) || before.def.kinds[kind] === undefined) return [];
    const fresh = Object.keys(fields).filter(
      (name) => !exists(before, kind, name) && isShown(after, kind, name),
    );
    if (fresh.length === 0) return [];
    const shown = new Set<string>();
    const lists = Object.values(after.def.screens ?? {}).flatMap((blocks) =>
      Object.entries(blocks ?? {}).flatMap(([name, block]) => {
        if (typeof block !== "object" || block === null || !("list" in block)) return [];
        const { list, show } = block as { list?: unknown; show?: ReadonlyArray<string> };
        const news = list === kind ? (show ?? []).filter((one) => fresh.includes(one)) : [];
        for (const one of news) shown.add(one);
        return news.length ? [quote(labelOf(name, block as { readonly words?: unknown }))] : [];
      }),
    );
    const listing = fresh.filter((name) => shown.has(name));
    if (listing.length === 0) return [];
    const names = listed(listing.map((name) => fieldLabel(after.def, kind, name)));
    return [
      ofKind(
        "news",
        manyOf(after.def, kind),
        `${names} ${listing.length === 1 ? "shows" : "show"} in ${listed(lists)}.`,
      ),
    ];
  });
}

/** What there is that wasn't there, by name, and what of it only the Space itself reads, by id. */
function addsOf(before: Side, after: Side, isNew: IsNew) {
  const kinds: string[] = [];
  const unseen: Array<{ readonly kind: string; readonly name: string }> = [];
  const onKinds: Array<{
    readonly names: ReadonlyArray<string>;
    readonly steps: ReadonlyArray<{
      readonly id: string;
      readonly word: string;
      readonly what: "stage" | "action";
    }>;
    readonly on: string;
    readonly about: string;
  }> = [];
  const options: Names[] = [];
  for (const [kind, now] of Object.entries(after.def.kinds)) {
    if (isNew(kind)) continue;
    const was = before.def.kinds[kind];
    const many = manyOf(after.def, kind);
    if (was === undefined) {
      kinds.push(many);
      continue;
    }
    const fresh = [...Object.keys(now.fields), ...Object.keys(now.values ?? {})].filter(
      (name) => !exists(before, kind, name),
    );
    onKinds.push({
      names: fresh
        .filter((name) => isShown(after, kind, name))
        .map((name) => fieldLabel(after.def, kind, name)),
      steps: [
        ...Object.keys(now.stages ?? {})
          .filter((stage) => was.stages?.[stage] === undefined)
          .map((stage) => ({
            id: `${kind} at ${stage}`,
            word: stageWord(after.def, kind, stage),
            what: "stage" as const,
          })),
        // One that leads to a new stage is said by that stage.
        ...Object.entries(now.moves ?? {})
          .filter(([move, { to }]) => was.moves?.[move] === undefined && was.stages?.[to])
          .map(([move]) => ({
            id: `${kind}.${move}`,
            word: moveWord(after.def, kind, move),
            what: "action" as const,
          })),
      ],
      on: ` to ${many}`,
      about: capital(many),
    });
    options.push(...optionsOf(after, before, kind));
    for (const name of fresh) if (!isShown(after, kind, name)) unseen.push({ kind, name });
  }
  const totals = Object.keys(after.c.figures)
    .filter(
      (name) =>
        before.c.figures[name] === undefined &&
        before.spaces.has(name.slice(0, name.indexOf("__"))),
    )
    .map((name) => `the total ${quote(figureWord(after.c, name))}`);
  return {
    /** Without the steps a line on who may take them already names. */
    adds: (said: ReadonlySet<string>) =>
      allNamed(
        "Adds",
        [
          { names: kinds },
          ...onKinds.map(({ names, steps, on, about }) => ({
            names: [
              ...names,
              ...(["stage", "action"] as const).flatMap((what) =>
                calledAll(
                  what,
                  steps
                    .filter((one) => one.what === what && !said.has(one.id))
                    .map(({ word }) => word),
                ),
              ),
            ],
            on,
            about,
          })),
          ...options,
          { names: calledAll("view", viewsOf(after, before)) },
          { names: totals },
        ],
        "news",
      ),
    unseen,
  };
}

const WORDS_ONLY = new Set(["words", "say", "name", "title", "as", "asks", "tick"]);
/** What these hold goes by names its author chose, and a field may well be called "name". */
const OF_NAMES = new Set(["kinds", "fields", "values", "stages", "moves", "rules", "sets", "with"]);
/** A definition's part as what it does: without its labels, and with its keys in one order. */
const doing = (value: unknown, own: ReadonlySet<string> = WORDS_ONLY): string =>
  JSON.stringify(value ?? null, (at, one: unknown) =>
    typeof one === "object" && one !== null && !Array.isArray(one)
      ? Object.fromEntries(
          Object.entries(one)
            .filter(([key]) => OF_NAMES.has(at) || !own.has(key))
            .sort(([a], [b]) => a.localeCompare(b)),
        )
      : one,
  );

/** What works differently on records people already keep: how a field is filled, or what a step does. */
function worksOf(
  before: Side,
  after: Side,
  /** Whether anyone but an owner opens a kind. */
  isOpened: (kind: string) => boolean,
  numbers: Numbers = new Map(),
) {
  const more: string[] = [];
  const itself: Line[] = [];
  const less: Line[] = [];
  const stops: Line[] = [];
  const how: Line[] = [];
  const inside: Line[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    if (now === undefined) continue;
    const many = manyOf(after.def, kind);
    const label = (name: string) => fieldLabel(after.def, kind, name);
    /** Said with the kind's name in it, and without where that name stands over it. */
    const said = (at: At, say: (on: string) => string) =>
      ofKind(at, many, say(` on ${many}`), say(""));
    const [started, starts] = [before.c.kinds[kind]?.stages[0], after.c.kinds[kind]?.stages[0]];
    if (started !== starts && starts !== undefined)
      how.push(
        ofKind(
          "news",
          many,
          `New ${many} now start at ${quote(stageWord(after.def, kind, starts))}.`,
          `New ones now start at ${quote(stageWord(after.def, kind, starts))}.`,
        ),
      );
    const unposted = was.posted === true && !now.posted;
    const untapped = Object.entries(was.fields).flatMap(([name, field]) =>
      field.tap && now.fields[name] && !now.fields[name].tap ? [name] : [],
    );
    const freed = Object.entries(was.moves ?? {}).flatMap(([move, one]) =>
      one.tap && now.moves?.[move] && !now.moves[move].tap ? [move] : [],
    );
    const alone = [
      ...(freed.length ? [actsWord(after.c, kind, freed)] : []),
      ...(untapped.length ? [`set ${listed(untapped.map(label))} on ${many}`] : []),
      // Money that is posted waits for a person each time it is added.
      ...(unposted && Object.values(before.c.kinds[kind]!.fields).some(({ ty }) => ty.t === "money")
        ? [`add ${many}`]
        : []),
    ];
    if (alone.length) more.push(`An agent can now ${listed(alone)} without asking anyone.`);
    const stays = (stage: string) => now.stages?.[stage] !== undefined;
    /** Stages at which one side locks a record and the other doesn't. */
    const lockedOnly = (one: typeof was, other: typeof was) =>
      Object.entries(one.stages ?? {}).flatMap(([stage, held]) => {
        const has = other.stages?.[stage];
        return held?.locks && has !== undefined && !has?.locks ? [stage] : [];
      });
    const those = (isAll: boolean, stages: ReadonlyArray<string>) =>
      capital(
        listed([
          ...(isAll ? [many] : []),
          ...(stages.length
            ? [
                `${many} at ${listed(stages.map((stage) => quote(stageWord(after.def, kind, stage))))}`,
              ]
            : []),
        ]),
      );
    const [unlocked, locked] = [lockedOnly(was, now), lockedOnly(now, was)];
    const reposted = !was.posted && now.posted === true;
    if (unposted || unlocked.length)
      more.push(`${those(unposted, unlocked)} can now be changed or removed.`);
    if (reposted || locked.length)
      stops.push(
        ofKind("news", many, `${those(reposted, locked)} can no longer be changed or removed.`),
      );
    const bySelf = Object.entries(now.moves ?? {})
      .filter(([move, { on }]) => on !== undefined && on !== was.moves?.[move]?.on)
      .map(([move]) => quote(moveWord(after.def, kind, move)));
    if (bySelf.length)
      itself.push(...must("itself", [`${listed(bySelf)} on ${many} can now happen by itself.`]));
    const steps = Object.entries(was.moves ?? {})
      .filter(([move, had]) => {
        const has = now.moves?.[move];
        // A step that is there on one side only is said on its own, with every move that led there.
        const both = (stage: string) => stays(stage) && was.stages?.[stage] !== undefined;
        const bare = (one: typeof had) => ({
          ...one,
          from: one.from.filter(both).toSorted(),
          only_if: undefined,
          tap: freed.includes(move) ? undefined : one.tap,
          asks: undefined,
          asked: one.asks,
        });
        return has !== undefined && doing(bare(had)) !== doing(bare(has));
      })
      .map(([move]) => quote(moveWord(after.def, kind, move)));
    if (steps.length)
      inside.push(
        said(
          "rest",
          (on) => `${listed(steps)} ${steps.length === 1 ? "works" : "work"} differently${on}.`,
        ),
      );
    const needed = Object.entries(was.fields)
      .filter(([name, field]) => !field.need && now.fields[name]?.need)
      .map(([name]) => label(name));
    if (needed.length)
      stops.push(said("news", (on) => `${listed(needed)}${on} must now be filled in.`));
    const neededAt = Object.entries(was.fields).flatMap(([name, field]) =>
      (now.fields[name]?.need_at ?? []).flatMap((stage) =>
        stage in (was.stages ?? {}) && !field.need_at?.includes(stage) ? [{ name, stage }] : [],
      ),
    );
    for (const [stage, some] of Map.groupBy(neededAt, (one) => one.stage))
      stops.push(
        said(
          "news",
          (on) =>
            `${listed(some.map(({ name }) => label(name)))}${on} must be filled in for ${quote(stageWord(after.def, kind, stage))}.`,
        ),
      );
    const fields = Object.entries(was.fields)
      .filter(([name, field]) => {
        const has = now.fields[name];
        if (!has) return false;
        // What is said on a line of its own is no news here.
        const bare = (one: typeof field) => ({
          ...one,
          ...(has.need ? { need: undefined } : {}),
          ...(field.need_at?.every((stage) => has.need_at?.includes(stage)) === false
            ? {}
            : { need_at: undefined }),
          ...(field.of && has.of ? { of: undefined } : {}),
          ...(untapped.includes(name) ? { tap: undefined } : {}),
          ...(numbers.has(`${kind}.${name}`) ? { pattern: undefined } : {}),
        });
        return doing(bare(field)) !== doing(bare(has));
      })
      .map(([name]) => name);
    for (const name of Object.keys(was.fields)) {
      const next = numbers.get(`${kind}.${name}`);
      if (next !== undefined)
        how.push(said("news", (on) => `Each new ${label(name)}${on} looks like ${next}.`));
    }
    const seen = fields.filter((name) => isShown(after, kind, name)).map(label);
    if (seen.length)
      inside.push(
        said(
          "rest",
          (on) => `${listed(seen)}${on} ${seen.length === 1 ? "is" : "are"} filled in differently.`,
        ),
      );
    const values = Object.keys(before.c.kinds[kind]?.values ?? {}).filter((name) => {
      const [had, has] = [before.c.kinds[kind]!.values[name], after.c.kinds[kind]?.values[name]];
      return had && has && meaningOf(before.c, had.node) !== meaningOf(after.c, has.node);
    });
    const isAmount = (name: string) => typeOf(after.c, kind, name)?.t === "money";
    const outcomes = (at: At, names: ReadonlyArray<string>) =>
      names.length === 0
        ? []
        : [said(at, (on) => `${listed(names.map(label))}${on} may come out differently.`)];
    how.push(...outcomes("news", values.filter(isAmount)));
    const others = values.filter((name) => !isAmount(name));
    inside.push(
      ...outcomes(
        "rest",
        others.filter((name) => isShown(after, kind, name)),
      ),
    );
    // A rule or a list may lean on one nobody is shown, whose name would tell them nothing.
    if (seen.length < fields.length || others.some((name) => !isShown(after, kind, name)))
      inside.push(
        said("rest", (on) => `Some details${on} are filled in or worked out differently.`),
      );
    if (was.done !== now.done) {
      const { done } = after.c.kinds[kind]!;
      const which = done && whichOf(after.c, kind, done);
      inside.push(
        ofKind(
          "rest",
          many,
          which?.length === 1 && which[0]!.those !== "" && which[0]!.except === undefined
            ? `Only ${many} ${which[0]!.those} now count as finished.`
            : `Changes when ${many} are finished.`,
        ),
      );
    }
    if (was.waits !== undefined && now.waits === undefined)
      less.push(...must("itself", [`No longer reminds people about ${many}.`]));
    else if (was.waits !== undefined && doing(was.waits) !== doing(now.waits)) {
      const asked = (side: Side) => side.c.kinds[kind]!.waits.map(({ on }) => on);
      // Someone who wasn't asked before is told of it; a role that wasn't is said by name elsewhere.
      const isOther = after.c.kinds[kind]!.waits.some(
        ({ on, who }) => who !== undefined && !asked(before).includes(on),
      );
      if (isOther)
        itself.push(...must("itself", [`Reminds other people about ${many} than before.`]));
      else
        inside.push(
          ofKind(
            "rest",
            many,
            `Changes when people are reminded about ${many}.`,
            "Changes when people are reminded.",
          ),
        );
    }
    // Following fewer records opens more, which the lines on access say.
    const [followed, follows] = [before.c.kinds[kind]!.follows, after.c.kinds[kind]!.follows];
    if (isOpened(kind) && follows.some((link) => !followed.includes(link)))
      less.push(
        ...must("who", [
          `Hides ${many} from anyone who can't open their ${listed(follows.map((link) => fieldWord(after.def, kind, link)))}.`,
        ]),
      );
    const differs = (part: "currency" | "prints" | "repeats" | "same") =>
      doing({ of: was[part] }) !== doing({ of: now[part] });
    if (differs("currency"))
      how.push(said("news", (on) => `Changes the currency of amounts${on}.`));
    if (differs("prints"))
      inside.push(ofKind("rest", many, `Changes how ${many} print.`, "Changes how they print."));
    if (differs("repeats"))
      inside.push(ofKind("rest", many, `Changes how ${many} repeat.`, "Changes how they repeat."));
    if (differs("same"))
      inside.push(
        ofKind(
          "rest",
          many,
          `Changes when two ${many} count as the same.`,
          "Changes when two count as the same.",
        ),
      );
  }
  return { more, itself, less, stops, how, inside };
}

/** The definition without its labels, pages and stories: two that match here work the same. */
const workings = ({ def }: Side) =>
  doing({ ...def, screens: undefined, examples: undefined }, new Set([...WORDS_ONLY].slice(0, -1)));

/** This side with some of what its records keep left out. */
const without = (
  side: Side,
  parts: ReadonlyArray<{ readonly kind: string; readonly name: string }>,
): Side => {
  const kinds = { ...side.def.kinds };
  for (const { kind, name } of parts) {
    const { fields, values, ...held } = kinds[kind]!;
    const others = <A>(of: Readonly<Record<string, A>>) =>
      Object.fromEntries(Object.entries(of).filter(([one]) => one !== name));
    kinds[kind] = {
      ...held,
      fields: others(fields),
      ...(values === undefined ? {} : { values: others(values) }),
    };
  }
  return { ...side, def: { ...side.def, kinds } };
};

/** Whether roles alone are different. */
const onlyRoles = (before: Side, after: Side) => {
  const bare = (side: Side): Side => ({ ...side, def: { ...side.def, roles: {} } });
  return worksAnew(before, after) && !worksAnew(bare(before), bare(after));
};

/** Whether anything but words, pages and examples is different. */
const worksAnew = (before: Side, after: Side) => workings(before) !== workings(after);

/** Totals that were there and may now say something else. */
const totalsOf = (before: Side, after: Side): ReadonlyArray<Line> => {
  const changed = Object.entries(after.c.figures).flatMap(([name, figure]) => {
    const was = before.c.figures[name];
    return was !== undefined && meaningOf(before.c, was.node) !== meaningOf(after.c, figure.node)
      ? [quote(figureWord(after.c, name))]
      : [];
  });
  return changed.length
    ? [
        {
          say: `The total${changed.length === 1 ? "" : "s"} ${listed(changed)} may come out differently.`,
          at: "news",
          about: "Totals",
          under: `${listed(changed)} may come out differently.`,
        },
      ]
    : [];
};

const lookOf = (after: Side, look: ReadonlyArray<NeedsLook>): ReadonlyArray<string> =>
  look.map(({ kind, count, why }) =>
    count === 1
      ? `1 ${oneOf(after.def, kind)} needs a look: ${why}.`
      : `${count} ${manyOf(after.def, kind)} need a look: ${why}.`,
  );

const total = (says: ReadonlyArray<string>) => says.reduce((sum, one) => sum + wordCount(one), 0);

/**
 * As much as a chat card holds, in order. Who sees or does more is always there, and so is every line that must be; whatever else is left out is under "Look at it first".
 */
function brief(
  way: number,
  access: ReadonlyArray<Access>,
  others: ReadonlyArray<Line>,
  /** Whether the draft's page says anything besides these. */
  hasMore: boolean,
): ReadonlyArray<string> {
  const who = waysOf(access).at(way)!;
  const shortOf = ({ say, short = say }: Line) => short;
  const kept = others.filter((line) => line.must);
  let left = WORDS - total([...who, ...kept.map(shortOf)]);
  let room = LINES - who.length - kept.filter((line) => shortOf(line) !== "").length;
  let cut =
    hasMore ||
    (way !== 0 && access.length > 0) ||
    access.some((one) => one.counts) ||
    (way === 0 && access.some((one) => one.long !== one.full)) ||
    kept.some((line) => shortOf(line) !== line.say);
  const said = others.filter((line) => {
    if (line.must) return true;
    const fits = room > 0 && wordCount(shortOf(line)) <= left;
    if (fits) {
      room -= 1;
      left -= wordCount(shortOf(line));
    }
    cut ||= !fits || shortOf(line) !== line.say;
    return fits;
  });
  return [...who, ...said.map(shortOf).filter((say) => say !== ""), ...(cut ? [REVIEW_REST] : [])];
}
/** Who sees or does more, from all of it to only their names. */
const waysOf = (access: ReadonlyArray<Access>) => [
  access.map((one) => one.long),
  access.map((one) => one.named),
  access.map((one) => one.short),
  access.length ? [allOf(access, "more")] : [],
];

/** New waits that may ask nobody, as everyone they ask can be left out by who they are. */
const unaskedOf = (
  before: Side,
  after: Side,
  holders: ReadonlyArray<Holder>,
  owners: ReadonlyArray<Pick<CompanyPerson, "id" | "name">>,
): ReadonlyArray<Line> =>
  Object.values(after.c.kinds).flatMap((kind) => {
    const had = before.c.kinds[kind.name]?.waits.filter((one) => canLeaveAllOut(before.c, one));
    const fresh = kind.waits.filter(
      (one) => canLeaveAllOut(after.c, one) && !had?.some(({ on }) => on === one.on),
    );
    const [on] = new Set(fresh.map((one) => one.on));
    if (on === undefined) return [];
    const many = manyOf(after.def, kind.name);
    const some = new Map<string | null, string>([
      ...owners.map(({ id, name }) => [id, name] as const),
      ...holders.flatMap(({ space, role, person, name }) =>
        space === kind.space && role === on ? [[person, name] as const] : [],
      ),
    ]);
    const [only] = some.values();
    return some.size === 1 && !some.has(null)
      ? must("itself", [
          `Only ${only} can be asked about ${many}, so nobody is asked about one that leaves them out.`,
        ])
      : lines("itself", [
          `If everyone asked about ${many} is left out of one, nobody is asked about it.`,
        ]);
  });

/** The number each serial field, as "kind.field", gives next where its pattern changed. */
type Numbers = ReadonlyMap<string, string>;

/**
 * What people will notice once this is live, all of it and what of it a chat card holds: who sees or does
 * more, what is gone, what is new, what stops them, and last what only works differently inside.
 */
export function cardLines(input: {
  readonly before: Side;
  readonly after: Side;
  readonly look: ReadonlyArray<NeedsLook>;
  /** Who has which role. */
  readonly held: ReadonlyArray<Holder>;
  /** What the same tap gives in the Space it is about. */
  readonly gives?: ReadonlyArray<Holder>;
  /** Who can open what is new here, or has a role again: said whatever else is left out. */
  readonly people?: ReadonlyArray<string>;
  /** Who its automations act as from now on. */
  readonly acts?: ReadonlyArray<string>;
  /** Spaces it moves in or takes out. */
  readonly places?: ReadonlyArray<string>;
  readonly numbers?: Numbers;
  /** How many saved views go by something that is gone. Never whose, or which. */
  readonly lostViews?: number;
  /** Open records nobody would be reminded of any more. */
  readonly quiet?: (GoingQuiet & { readonly sure: boolean }) | undefined;
  /** What owners switched on themselves that has nothing left to watch, by name. */
  readonly stops?: ReadonlyArray<string>;
  /** Everyone whom an owner's answer can come from. */
  readonly owners?: ReadonlyArray<Pick<CompanyPerson, "id" | "name">>;
  /** Words people read on records they have that are other words from now on. */
  readonly renamed?: ReadonlyArray<string>;
  /** What an owner changed by hand, in the words Settings had for it. */
  readonly typed?: ReadonlyArray<string> | undefined;
  /** What a ready-made update says of itself, which then stands for everything new in it. */
  readonly news?: ReadonlyArray<string>;
  /** What an update leaves as it is here, or puts in place of theirs. */
  readonly kept?: ReadonlyArray<string>;
  readonly naming: Naming;
}): {
  readonly lines: ReadonlyArray<string>;
  readonly brief: ReadonlyArray<string>;
  readonly says: AvalonEngineChangeSays;
} {
  const { before, after, held, gives = [], people = [], acts = [], places = [] } = input;
  const { lostViews = 0, stops: watches = [], typed, news = [], kept = [], renamed = [] } = input;
  const isNew: IsNew = (kind) => {
    const home = after.c.kinds[kind]?.space;
    return home !== undefined && !before.spaces.has(home);
  };
  const { gains, losses, less, hides, opened } = peopleSay({
    before,
    after,
    held,
    now: [...held, ...gives],
    // Who opens a Space that is new is one line, unless this gives its roles.
    isSaid: (kind) =>
      !isNew(kind) || gives.some(({ space }) => space === after.c.kinds[kind]?.space),
  });
  const unheld = gainsUnheld({ before, after, held: [...held, ...gives], isNew });
  const stops = stopsOf(before, after, isNew, opened);
  const works = worksOf(before, after, opened, input.numbers);
  const adds = addsOf(before, after, isNew);
  const mail = mailSays(before, after, isNew);
  // What mail fills in is said by the line on mail itself, where a kind is new.
  const takes = takesSays(before, after, isNew).filter(
    ({ kind, name }) => name !== "mail_read" || !mail.some((one) => one.kind === kind),
  );
  const roles = new Set(held.map(({ space, role }) => heldIn(space, role)));
  const itself = (most?: number) =>
    itselfSays({
      ...input.naming,
      c: after.c,
      spaces: [...before.spaces],
      was: { c: before.c, holds: (role, space) => roles.has(heldIn(space, role)) },
      most,
    });
  const asked = itself(ASKED);
  const unasked = unaskedOf(before, after, [...held, ...gives], input.owners ?? []);
  /** What people may do or see, lose, get and be stopped by; `said` are the steps `gains` names. */
  const notices = (said: ReadonlySet<string>): ReadonlyArray<Line> => [
    ...must("who", people),
    ...(typed ?? []).map((say): Line => ({ say, at: "news", must: true })),
    ...renamed.map((say, at): Line => ({
      say,
      at: "goes",
      must: true,
      ...(at < RENAMES ? {} : { short: "" }),
    })),
    ...must("who", [...works.more, ...stops.more]),
    ...unasked,
    ...losses.map(({ say, short }, at): Line => ({
      say,
      short: losses.length <= LOSSES ? short : at === 0 ? less : "",
      at: "who",
      must: true,
    })),
    ...works.less,
    ...stops.gone,
    ...must(
      "goes",
      lostViews === 0
        ? []
        : [
            lostViews === 1
              ? "1 saved view uses something this removes, so it goes too."
              : `${lostViews} saved views use something this removes, so they go too.`,
          ],
    ),
    ...must("goes", input.quiet === undefined ? [] : [quietSays(input.quiet, input.quiet.sure)]),
    ...(watches.length === 0
      ? []
      : [
          {
            say: `Switches off ${listed(watches.map(quote))}: what ${watches.length === 1 ? "it watches" : "they watch"} goes.`,
            short: `Switches off ${watches.length === 1 ? "1 automation" : `${watches.length} automations`}: what ${watches.length === 1 ? "it watches" : "they watch"} goes.`,
            at: "goes" as const,
            must: true,
          },
        ]),
    ...must("goes", lookOf(after, input.look)),
    ...(typed === undefined ? [...adds.adds(said), ...whereOf(before, after, isNew)] : []),
    ...[...unheld, ...hides].map((line): Line => ({ ...line, at: "who" })),
    ...itself().map((say, at): Line => ({ say, short: asked[at]!, at: "itself", must: true })),
    ...takes.map(({ say, many }) =>
      many === undefined ? must("itself", [say])[0]! : ofKind("rest", many, say),
    ),
    ...works.itself,
    ...must("itself", acts),
    ...must("goes", kept),
    ...mail.map((line): Line => ({ ...line, at: "itself", must: true })),
    ...lines("news", places),
    ...stops.stops,
    ...works.stops,
    ...works.how,
    ...totalsOf(before, after),
  ];
  const inside = typed === undefined ? [...stops.inside, ...works.inside] : stops.inside;
  const toldSteps = new Set(gains.flatMap((one) => one.steps));
  const ways = waysOf(gains);
  const most = notices(toldSteps);
  const isFolded = ({ at }: Line) => at === "rest" || (at === "news" && news.length > 0);
  const says = (all: ReadonlyArray<Line>): AvalonEngineChangeSays => {
    const partsOf = (line: Line) => line.parts ?? [line];
    const at = (place: At) =>
      all.filter((line) => line.at === place && !isFolded(line)).flatMap(partsOf);
    const rest = all.filter(isFolded).flatMap(partsOf);
    const said = (parts: ReadonlyArray<Part>) => [...new Set(parts.map(({ say }) => say))];
    return {
      news: news.length > 0 ? news : said(at("news")),
      goes: said(at("goes")),
      who: [...gains.map((one) => one.full), ...said(at("who"))],
      itself: said(at("itself")),
      rest: [...Map.groupBy(rest, ({ about }) => about)]
        .toSorted(([a], [b]) => Number(a !== undefined) - Number(b !== undefined))
        .map(([about, parts]) => ({
          ...(about === undefined ? {} : { about }),
          lines: [...new Set(parts.map(({ say, under = say }) => capital(under)))],
        })),
    };
  };
  /** A chat card's lines, after what an update says of itself. */
  const withNews = (way: number, who: typeof gains, all: ReadonlyArray<Line>, hasMore: boolean) => {
    const shown = news.length > 0 ? all.filter((line) => !isFolded(line)) : all;
    return [...news, ...brief(way, who, shown, hasMore || shown.length < all.length)];
  };
  if (gains.length || most.length) {
    const way = ways.findIndex((who) => total([...who, ...people]) <= WHO);
    return {
      lines: [...gains.map((one) => one.full), ...[...most, ...inside].map((line) => line.say)],
      brief: withNews(way, gains, way === 0 ? most : notices(new Set()), inside.length > 0),
      says: says([...most, ...inside]),
    };
  }
  if (inside.length)
    return {
      lines: inside.map((line) => line.say),
      brief: withNews(0, [], inside, false),
      says: says(inside),
    };
  const [only, at]: readonly [string, At] = onlyRoles(before, after)
    ? ["Changes a role, but not what anyone sees or does now.", "rest"]
    : !worksAnew(before, after)
      ? ["Changes only words or how pages are laid out.", "rest"]
      : worksAnew(before, without(after, adds.unseen))
        ? // Nothing says this one is harmless, so it is never folded away.
          ["Changes how this works in a way this card can't name. Look at it first.", "goes"]
        : ["Adds details it fills in for itself, which no list shows.", "rest"];
  return { lines: [only], brief: [only], says: says(lines(at, [only])) };
}
