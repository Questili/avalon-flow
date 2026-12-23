import { testsIn, walk, type C, type Def, type Node } from "../lang.ts";
import { asOffered, givesName, heldIn, isWhole, joined, widened } from "../roles.ts";
import { labelOf, optionLabel } from "../service/words.ts";
import { maySet } from "../sight.ts";
import { itselfSays, named } from "./can.ts";
import { cantSee, doesOn, hiddenOn, hiddenWords, moneyFirst } from "./roleWords.ts";
import { isYesNo, whichOf } from "./ruleWords.ts";
import {
  capital,
  figureWord,
  fieldWord,
  either,
  listed,
  manyOf,
  moveWord,
  oneOf,
  roleWord,
  stageWord,
  typeOf,
  wordCount,
} from "./words.ts";

/** What a chat card holds before it sends its reader to the draft, whose page has room for all of it. */
const LINES = 5;
const WORDS = 60;
/** Who sees what, and what they don't, may take this much of it before it is said shorter. */
const WHO = 90;
const REST = "Look at it first for the rest.";
/** Names of one sort a chat card holds before it counts the rest. */
const NAMES = 6;
/** Words of what an agent is asked that a chat card holds. */
const ASKED = 12;

type Line = {
  readonly say: string;
  /** The same for a chat card, where it is too long for one. */
  readonly short?: string;
  /** On the chat card whatever else is left out. */
  readonly must?: boolean;
};
const lines = (says: ReadonlyArray<string>): ReadonlyArray<Line> => says.map((say) => ({ say }));
const must = (says: ReadonlyArray<string>): ReadonlyArray<Line> =>
  says.map((say) => ({ say, must: true }));
const quote = (word: string) => `“${word}”`;
/** "the step “packed”", "the views “Out now” and “Due back”". */
const calledAll = (what: string, names: ReadonlyArray<string>) =>
  names.length ? [`the ${what}${names.length === 1 ? "" : "s"} ${listed(names.map(quote))}`] : [];
/** Names on one thing, then on the next: "Adds tag to gear, and pickup time to rentals." */
type Names = { readonly names: ReadonlyArray<string>; readonly on?: string };
const allNamed = (verb: string, all: ReadonlyArray<Names>, must = false): ReadonlyArray<Line> => {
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
  return [{ say: say(Infinity), short: say(NAMES), must }];
};

/** What a role may newly see or do, with a shorter way to say it when the card is full. */
type Access = {
  readonly who: string;
  readonly long: string;
  /** Without what each may do, but with everything they see and don't. */
  readonly named: string;
  readonly short: string;
  /** Whether even the long way counts some of what stays hidden. */
  readonly counts: boolean;
  /** The steps `long` names, as "kind.move". */
  readonly steps: ReadonlyArray<string>;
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
/** Whether anyone holds a role where a kind lives. What a role nobody has may do is news to nobody. */
type Holds = (role: string, kind: string) => boolean;
/** People as a line about them starts. */
type Given = ReadonlyMap<
  string,
  ReadonlyArray<{
    readonly name: string;
    readonly everyone: boolean;
    /** The roles they have there already, by name. */
    readonly has?: ReadonlyArray<string>;
  }>
>;
/** How a line names what the definition leaves open: the company's currency and its agent. */
export type Naming = { readonly home: string; readonly agent?: string | undefined };

/** One side with a single role that gives all that `roles` do. */
const asOneRole = (side: Side, role: string, roles: ReadonlyArray<string>): Side => {
  const grants: Record<string, Side["c"]["roles"][string][string]> = {};
  for (const one of roles)
    for (const [kind, held] of Object.entries(side.c.roles[one] ?? {}))
      grants[kind] = [...(grants[kind] ?? []), ...held];
  return { ...side, c: { ...side.c, roles: { [role]: grants } } };
};
/** What a role gives on a kind, all its grants together. */
const givenOn = (side: Side | undefined, role: string, kind: string) => {
  const grants = side?.c.roles[role]?.[kind];
  return grants && joined(grants);
};
const visible = (side: Side, role: string, kind: string): ReadonlySet<string> => {
  const grant = givenOn(side, role, kind);
  if (grant === undefined) return new Set();
  return (
    grant.show ??
    new Set([
      ...(side.c.kinds[kind]!.stages.length ? ["stage"] : []),
      ...Object.keys(side.c.kinds[kind]!.fields),
      ...Object.keys(side.c.kinds[kind]!.values),
    ])
  );
};
const exists = (side: Side, kind: string, name: string) =>
  name === "stage"
    ? !!side.c.kinds[kind]?.stages.length
    : side.c.kinds[kind]?.fields[name] !== undefined ||
      side.c.kinds[kind]?.values[name] !== undefined;

/** "add, edit and use “hand out” on some pieces": a step's own name is quoted, never made a verb. */
const actsWord = (def: Def, kind: string, acts: ReadonlyArray<string>, which = "") => {
  const own = { add: "add", edit: "edit", reverse: "take back" } as Record<string, string>;
  const steps = [
    ...new Set(
      acts.filter((act) => own[act] === undefined).map((act) => quote(moveWord(def, kind, act))),
    ),
  ];
  return `${listed([...acts.flatMap((act) => own[act] ?? []), ...(steps.length ? [`use ${listed(steps)}`] : [])])} ${steps.length ? "on " : ""}${which}${manyOf(def, kind)}`;
};

/** Whether a role may now open records it couldn't, by its own test or one it no longer follows. */
const opensMore = (before: Side, after: Side, role: string, kind: string): boolean => {
  const test = (side: Side) => {
    const see = givenOn(side, role, kind)?.see;
    return see === undefined ? "all" : meaningOf(side.c, see);
  };
  const followed = after.c.kinds[kind]?.follows ?? [];
  return (
    test(before) !== test(after) ||
    (before.c.kinds[kind]?.follows ?? []).some((link) => !followed.includes(link))
  );
};

/** What a role isn't shown on records it opens, or only on some: what an owner most wants to be sure of. */
const withheld = (side: Side, role: string, kind: string): ReadonlyArray<string> => {
  const grants = side.c.roles[role]![kind]!;
  const many = manyOf(side.def, kind);
  const none = hiddenOn(side.c, kind, grants);
  const [whole, partly] = [true, false].map((is) =>
    [...visible(side, role, kind)].filter(
      (name) => !none.includes(name) && isWhole(grants, givesName(name)) === is,
    ),
  ) as [string[], string[]];
  const say = (names: ReadonlyArray<string>, on: string) =>
    names.length
      ? [
          `${hiddenWords(side.c, kind, names, names === none ? [...whole, ...partly] : whole).hides} on ${on}`,
        ]
      : [];
  return [...say(none, many), ...say(partly, `some ${many}`)];
};

/** Who sees or does more than today, one entry for each role. */
function accessOf(before: Side, after: Side, holds: Holds, people?: string): ReadonlyArray<Access> {
  const out: Access[] = [];
  for (const [role, grants] of Object.entries(after.c.roles)) {
    const all: string[] = [];
    const some: string[] = [];
    const fields: string[] = [];
    const acts: string[] = [];
    const hidden: string[] = [];
    const steps: string[] = [];
    for (const [kind, held] of Object.entries(grants)) {
      if (!holds(role, kind)) continue;
      const grant = joined(held);
      const was = givenOn(before, role, kind);
      const many = manyOf(after.def, kind);
      const every = grant.see === undefined && !after.c.kinds[kind]?.follows.length;
      const whole = [...grant.full].filter((name) => !was?.full.has(name));
      if (whole.length)
        fields.push(
          `${listed(whole.map((name) => fieldWord(after.def, kind, name)))} on ${many}, counting what they can't open`,
        );
      if (was === undefined) {
        (every ? all : some).push(many);
        hidden.push(...withheld(after, role, kind));
        if (grant.do.size)
          acts.push(`${doesOn(after.c, kind, grant.do)} ${every ? "" : "some "}${many}`);
        continue;
      }
      if (opensMore(before, after, role, kind)) {
        if (every) all.push(many);
        else some.push(`other ${many}`);
        hidden.push(...withheld(after, role, kind));
      }
      const saw = visible(before, role, kind);
      const more = moneyFirst(after.c, kind, [...visible(after, role, kind)]).filter(
        (name) =>
          !saw.has(name) &&
          (exists(before, kind, name) || typeOf(after.c, kind, name)?.t === "money"),
      );
      for (const [on, names] of Map.groupBy(more, (name) =>
        isWhole(held, givesName(name)) ? many : `some ${many}`,
      ))
        fields.push(`${listed(names.map((name) => fieldWord(after.def, kind, name)))} on ${on}`);
      const newly = [...grant.do].filter((act) => !was.do.has(act));
      steps.push(...newly.map((act) => `${kind}.${act}`));
      for (const [which, some] of Map.groupBy(newly, (act) =>
        isWhole(held, (one) => one.do.has(act)) ? "" : "some ",
      ))
        acts.push(actsWord(after.def, kind, some, which));
      const wider = widened(before.c.roles[role]![kind]!, held, [...saw], (see) =>
        meaningOf(after.c, see),
      );
      const further = wider.shows.filter((name) => exists(after, kind, name));
      if (further.length)
        fields.push(
          `${listed(further.map((name) => fieldWord(after.def, kind, name)))} on other ${many}`,
        );
      if (wider.does.length) acts.push(actsWord(after.def, kind, wider.does, "other "));
      const freed = [...was.fixed].filter((name) => maySet(after.c, grant, kind, name));
      if (freed.length && grant.do.size)
        acts.push(
          `change ${listed(freed.map((name) => fieldWord(after.def, kind, name)))} on ${many}`,
        );
    }
    const sees = [
      ...(all.length ? [`all ${listed(all)}`] : []),
      ...(some.length ? [`some ${listed(some)}`] : []),
      ...fields,
    ];
    if (!sees.length && !acts.length) continue;
    const who = people ?? roleWord(role);
    const kinds = [
      ...(all.length ? [`all ${listed(all)}`] : []),
      ...(some.length ? [`some ${listed(some)}`] : []),
    ];
    const cant = hidden.length ? [cantSee(hidden)] : [];
    out.push({
      who,
      steps,
      counts: hidden.some((line) => line.includes("other details")),
      long: [
        `${[
          ...(sees.length ? [`${who} will see ${listed(sees)}`] : []),
          ...(acts.length ? [`${sees.length ? "and " : `${who} `}can ${listed(acts)}`] : []),
        ].join(" ")}.`,
        ...cant,
      ].join(" "),
      named: [
        `${who} will ${sees.length ? `see ${listed(sees)}` : "do more here"}${acts.length && sees.length ? ", and can change some of it" : ""}.`,
        ...cant,
      ].join(" "),
      short: kinds.length
        ? `${who} will see ${listed([...kinds, ...(fields.length ? ["more details"] : [])])}${hidden.length ? ", but not everything on them" : ""}.`
        : `${who} will ${sees.length ? "see" : "do"} more here.`,
    });
  }
  return out;
}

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
            on: ` in ${fieldWord(side.def, kind, name)} on ${manyOf(side.def, kind)}`,
          },
        ];
  });

/** What people could do and no longer can, what is refused or let through now, and who hears why. */
function stopsOf(before: Side, after: Side, isNew: IsNew, holds: Holds) {
  const gone: Names[] = [];
  const less: string[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    const many = manyOf(before.def, kind);
    if (now === undefined) {
      gone.push({ names: [`all ${many}`] });
      continue;
    }
    const steps = [
      ...Object.keys(was.stages ?? {})
        .filter((stage) => now.stages?.[stage] === undefined)
        .map((stage) => stageWord(before.def, kind, stage)),
      ...Object.entries(was.moves ?? {})
        .filter(([move, { to }]) => now.moves?.[move] === undefined && now.stages?.[to])
        .map(([move]) => moveWord(before.def, kind, move)),
    ];
    gone.push(
      {
        names: [
          ...calledAll("step", steps),
          ...Object.keys(was.fields)
            .filter((name) => !exists(after, kind, name))
            .map((name) => fieldWord(before.def, kind, name)),
          ...Object.keys(was.values ?? {})
            .filter((name) => !exists(after, kind, name) && isShown(before, kind, name))
            .map((name) => fieldWord(before.def, kind, name)),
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
        .map((name) => `the total ${figureWord(before.c, name)}`),
    },
  );
  for (const [role, grants] of Object.entries(before.c.roles)) {
    const unseen: string[] = [];
    const undone: string[] = [];
    for (const kind of Object.keys(grants)) {
      if (!holds(role, kind)) continue;
      const was = givenOn(before, role, kind)!;
      const now = givenOn(after, role, kind);
      const many = manyOf(before.def, kind);
      if (now === undefined) {
        unseen.push(many);
        continue;
      }
      const words = (names: ReadonlyArray<string>, on: string) =>
        names.length
          ? [`${listed(names.map((name) => fieldWord(before.def, kind, name)))} on ${on}`]
          : [];
      const sees = visible(after, role, kind);
      const fewer = widened(after.c.roles[role]![kind]!, grants[kind]!, [...sees], (see) =>
        meaningOf(before.c, see),
      );
      unseen.push(
        ...words(
          moneyFirst(before.c, kind, [...visible(before, role, kind)]).filter(
            (name) => !sees.has(name) && exists(after, kind, name),
          ),
          many,
        ),
        ...words(
          fewer.shows.filter((name) => exists(before, kind, name)),
          `some ${many}`,
        ),
      );
      if (fewer.does.length) undone.push(actsWord(before.def, kind, fewer.does, "some "));
      const acts = [...was.do].filter((act) => !now.do.has(act));
      if (acts.length) undone.push(actsWord(before.def, kind, acts));
    }
    if (unseen.length) less.push(`${roleWord(role)} will no longer see ${listed(unseen)}.`);
    if (undone.length) less.push(`${roleWord(role)} can no longer ${listed(undone)}.`);
  }
  const rules = new Set<string>();
  const dropped = new Set<string>();
  /** Same words, another test: nothing else on the card would say it. */
  const changed = new Set<string>();
  const told = new Set<string>();
  const inside = new Set<string>();
  for (const kind of new Set([...Object.keys(after.def.kinds), ...Object.keys(before.def.kinds)])) {
    if (isNew(kind)) continue;
    const had = rulesOf(before.def, kind);
    const has = rulesOf(after.def, kind);
    const fresh = has.filter((one) => !had.some((was) => isSameRule(was, one)));
    const old = had.filter((one) => !has.some((now) => isSameRule(now, one)));
    for (const one of fresh) {
      const { part } = one;
      const ofNew = part && before.def.kinds[kind]?.[part.in]?.[part.name] === undefined;
      if (old.some((was) => was.say === one.say)) changed.add(one.say);
      else if (ofNew) inside.add(`New rule: “${one.say}”`);
      else rules.add(one.say);
    }
    if (Object.keys(before.c.roles).some((role) => holds(role, kind)))
      for (const one of has)
        if (one.tell && !had.some((was) => isSameRule(was, one) && was.tell)) told.add(one.say);
    for (const one of old) {
      if (has.some((now) => now.say === one.say)) continue;
      const { part } = one;
      // A step that is gone takes its rules with it, and is said itself.
      if (part && after.def.kinds[kind]?.[part.in]?.[part.name] === undefined) continue;
      if (after.def.kinds[kind] === undefined) continue;
      if (fresh.some((now) => looksAtAll(now, one))) inside.add(`Rule replaced: “${one.say}”`);
      else dropped.add(one.say);
    }
  }
  const quoted = (title: string, says: ReadonlySet<string>) =>
    `${says.size === 1 ? title : title.replace("this rule checks", "these rules check").replace(/rule$/, "rules")}: ${[...says].map(quote).join(" ")}`;
  const both = rules.size > 2 ? [...rules].slice(0, 2) : [...rules];
  return {
    more: told.size
      ? [
          `Anyone stopped reads why, even about what they can't open: ${[...told].map(quote).join(" ")}`,
        ]
      : [],
    less,
    gone: [
      ...allNamed("Removes", gone, true),
      ...(dropped.size ? must([quoted("Removed rule", dropped)]) : []),
    ],
    stops: [
      ...(changed.size ? must([quoted("Changes what this rule checks", changed)]) : []),
      ...(rules.size
        ? [
            {
              say: quoted("New rule", rules),
              short: `${quoted("New rule", new Set(both))}${both.length < rules.size ? ` and ${rules.size - both.length} more` : ""}`,
            },
          ]
        : []),
    ],
    inside: [...inside],
  };
}

/** What there is that wasn't there, by name, and what of it only the Space itself reads. */
function addsOf(before: Side, after: Side, isNew: IsNew, holds: Holds) {
  const kinds: string[] = [];
  const hides: string[] = [];
  const inside: Names[] = [];
  const onKinds: Array<{
    readonly names: ReadonlyArray<string>;
    readonly steps: ReadonlyArray<{ readonly id: string; readonly word: string }>;
    readonly on: string;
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
    const words = (names: ReadonlyArray<string>) =>
      names.map((name) => fieldWord(after.def, kind, name));
    for (const [role, { [kind]: grants }] of Object.entries(after.c.roles)) {
      if (grants === undefined || givenOn(before, role, kind) === undefined) continue;
      const hidden = hiddenOn(after.c, kind, grants).filter((name) => !exists(before, kind, name));
      if (hidden.length && holds(role, kind))
        hides.push(
          cantSee([`${hiddenWords(after.c, kind, hidden, []).hides} on ${many}`], roleWord(role)),
        );
    }
    onKinds.push({
      names: words(fresh.filter((name) => isShown(after, kind, name))),
      steps: [
        ...Object.keys(now.stages ?? {})
          .filter((stage) => was.stages?.[stage] === undefined)
          .map((stage) => ({ id: `${kind} at ${stage}`, word: stageWord(after.def, kind, stage) })),
        // One that leads to a new stage is that step.
        ...Object.entries(now.moves ?? {})
          .filter(([move, { to }]) => was.moves?.[move] === undefined && was.stages?.[to])
          .map(([move]) => ({ id: `${kind}.${move}`, word: moveWord(after.def, kind, move) })),
      ],
      on: ` to ${many}`,
    });
    options.push(...optionsOf(after, before, kind));
    inside.push({
      names: words(fresh.filter((name) => !isShown(after, kind, name))),
      on: ` to ${many}`,
    });
  }
  const totals = Object.keys(after.c.figures)
    .filter(
      (name) =>
        before.c.figures[name] === undefined &&
        before.spaces.has(name.slice(0, name.indexOf("__"))),
    )
    .map((name) => `the total ${figureWord(after.c, name)}`);
  return {
    /** Without the steps a line on who may take them already names. */
    adds: (said: ReadonlySet<string>) =>
      allNamed("Adds", [
        { names: kinds },
        ...onKinds.map(({ names, steps, on }) => ({
          names: [
            ...names,
            ...calledAll(
              "step",
              steps.filter(({ id }) => !said.has(id)).map(({ word }) => word),
            ),
          ],
          on,
        })),
        ...options,
        { names: calledAll("view", viewsOf(after, before)) },
        { names: totals },
      ]),
    hides,
    inside: allNamed("Adds", inside).map(({ say }) => say),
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
  const itself: string[] = [];
  const less: string[] = [];
  const stops: string[] = [];
  const how: string[] = [];
  const inside: string[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    if (now === undefined) continue;
    const many = manyOf(after.def, kind);
    const unposted = was.posted === true && !now.posted;
    const untapped = Object.entries(was.fields).flatMap(([name, field]) =>
      field.tap && now.fields[name] && !now.fields[name].tap ? [name] : [],
    );
    const freed = Object.entries(was.moves ?? {}).flatMap(([move, one]) =>
      one.tap && now.moves?.[move] && !now.moves[move].tap ? [move] : [],
    );
    const alone = [
      ...(freed.length ? [actsWord(after.def, kind, freed)] : []),
      ...(untapped.length
        ? [`set ${listed(untapped.map((name) => fieldWord(after.def, kind, name)))} on ${many}`]
        : []),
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
      stops.push(`${those(reposted, locked)} can no longer be changed or removed.`);
    const bySelf = Object.entries(now.moves ?? {})
      .filter(([move, { on }]) => on !== undefined && on !== was.moves?.[move]?.on)
      .map(([move]) => quote(moveWord(after.def, kind, move)));
    if (bySelf.length) itself.push(`${listed(bySelf)} on ${many} can now happen by itself.`);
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
        `${listed(steps)} ${steps.length === 1 ? "does" : "do"} something different on ${many}.`,
      );
    const needed = Object.entries(was.fields)
      .filter(([name, field]) => !field.need && now.fields[name]?.need)
      .map(([name]) => fieldWord(after.def, kind, name));
    if (needed.length) stops.push(`${capital(listed(needed))} on ${many} must now be filled in.`);
    const neededAt = Object.entries(was.fields).flatMap(([name, field]) =>
      (now.fields[name]?.need_at ?? []).flatMap((stage) =>
        stage in (was.stages ?? {}) && !field.need_at?.includes(stage) ? [{ name, stage }] : [],
      ),
    );
    for (const [stage, some] of Map.groupBy(neededAt, (one) => one.stage))
      stops.push(
        `${capital(listed(some.map(({ name }) => fieldWord(after.def, kind, name))))} on ${many} must be filled in for ${quote(stageWord(after.def, kind, stage))}.`,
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
      .map(([name]) => fieldWord(after.def, kind, name));
    for (const name of Object.keys(was.fields)) {
      const next = numbers.get(`${kind}.${name}`);
      if (next !== undefined)
        how.push(`The next ${fieldWord(after.def, kind, name)} on ${many} is ${next}.`);
    }
    if (fields.length)
      inside.push(
        `Changes how ${listed(fields)} ${fields.length === 1 ? "is" : "are"} filled in on ${many}.`,
      );
    const values = Object.keys(before.c.kinds[kind]?.values ?? {}).filter((name) => {
      const [had, has] = [before.c.kinds[kind]!.values[name], after.c.kinds[kind]?.values[name]];
      return had && has && meaningOf(before.c, had.node) !== meaningOf(after.c, has.node);
    });
    const isAmount = (name: string) => typeOf(after.c, kind, name)?.t === "money";
    const [amounts, others] = [true, false].map((is) =>
      values
        .filter((name) => isAmount(name) === is)
        .map((name) => fieldWord(after.def, kind, name)),
    ) as [string[], string[]];
    if (amounts.length)
      how.push(`${capital(listed(amounts))} on ${many} may come out differently.`);
    if (others.length) inside.push(`Works out ${listed(others)} on ${many} differently.`);
    if (was.done !== now.done) {
      const { done } = after.c.kinds[kind]!;
      const which = done && whichOf(after.c, kind, done);
      inside.push(
        which?.length === 1 && which[0]!.those !== "" && which[0]!.except === undefined
          ? `Only ${many} ${which[0]!.those} now count as finished.`
          : `Changes when ${many} are finished.`,
      );
    }
    if (was.waits !== undefined && now.waits === undefined)
      less.push(`No longer reminds people about ${many}.`);
    else if (was.waits !== undefined && doing(was.waits) !== doing(now.waits))
      itself.push(`Changes who is reminded about ${many}, or when.`);
    // Following fewer records opens more, which the lines on access say.
    const [followed, follows] = [before.c.kinds[kind]!.follows, after.c.kinds[kind]!.follows];
    if (isOpened(kind) && follows.some((link) => !followed.includes(link)))
      less.push(
        `Hides ${many} from anyone who can't open their ${listed(follows.map((link) => fieldWord(after.def, kind, link)))}.`,
      );
    const rest = ({ currency, prints, repeats, same }: typeof was) =>
      doing({ currency, prints, repeats, same });
    if (rest(was) !== rest(now)) inside.push(`Changes how ${many} are kept.`);
  }
  return { more, itself, less, stops, how, inside };
}

/** The definition without its labels, pages and stories: two that match here work the same. */
const workings = ({ def }: Side) =>
  doing({ ...def, screens: undefined, examples: undefined }, new Set([...WORDS_ONLY].slice(0, -1)));

/** Whether anything but words, pages and examples is different. */
const worksAnew = (before: Side, after: Side) => workings(before) !== workings(after);

/** A formula with everything it leans on, so a change further down counts as a change here. */
const meaningOf = (c: C, node: Node, seen: ReadonlySet<string> = new Set()): string => {
  const leans: string[] = [];
  walk(node, (one) => {
    if (one.op !== "value") return;
    const key = `${one.kind}.${one.name}`;
    const value = c.kinds[one.kind]?.values[one.name];
    if (value !== undefined && !seen.has(key))
      leans.push(`${key}=${meaningOf(c, value.node, new Set([...seen, key]))}`);
  });
  // A step more or less on a list changes a choice's options, not what the formula works out.
  return JSON.stringify([node, leans], (key, value) =>
    key === "ty" && value?.t === "choice" ? "choice" : value,
  );
};

/** Totals that were there and may now say something else. */
const totalsOf = (before: Side, after: Side): ReadonlyArray<string> => {
  const changed = Object.entries(after.c.figures).flatMap(([name, figure]) => {
    const was = before.c.figures[name];
    return was !== undefined && meaningOf(before.c, was.node) !== meaningOf(after.c, figure.node)
      ? [figureWord(after.c, name)]
      : [];
  });
  return changed.length
    ? [`The total${changed.length === 1 ? "" : "s"} ${listed(changed)} may come out differently.`]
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
 * As much as a chat card holds, in order. Who sees or does more is always there, every role by name,
 * and so is every line that must be; whatever else is left out is under "Look at it first".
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
  let room = LINES - who.length - kept.length;
  let cut =
    hasMore ||
    (way !== 0 && access.length > 0) ||
    access.some((one) => one.counts) ||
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
  return [...who, ...said.map(shortOf), ...(cut ? [REST] : [])];
}
/** Who sees or does more, from all of it to only their names. */
const waysOf = (access: ReadonlyArray<Access>) => [
  access.map((one) => one.long),
  access.map((one) => one.named),
  access.map((one) => one.short),
  access.length ? [`${listed(access.map((one) => one.who))} will see or do more.`] : [],
];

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
  /** The roles somebody has, as `heldIn` names them. */
  readonly held: ReadonlySet<string>;
  /** Who the same tap gives a role in the Space it is about. */
  readonly gives?: { readonly space: string; readonly to: Given };
  /** Who can open what is new here, or has a role again: said whatever else is left out. */
  readonly people?: ReadonlyArray<string>;
  /** Who its automations act as from now on. */
  readonly acts?: ReadonlyArray<string>;
  /** Spaces it moves in or takes out. */
  readonly places?: ReadonlyArray<string>;
  readonly numbers?: Numbers;
  readonly naming: Naming;
}): { readonly lines: ReadonlyArray<string>; readonly brief: ReadonlyArray<string> } {
  const { people = [], acts = [], places = [] } = input;
  const byRole = (side: Side): Side => ({ ...side, c: asOffered(side.c) });
  const before = byRole(input.before);
  const after = byRole(input.after);
  const isNew: IsNew = (kind) => {
    const home = after.c.kinds[kind]?.space;
    return home !== undefined && !before.spaces.has(home);
  };
  const holds: Holds = (role, kind) => {
    const home = (after.c.kinds[kind] ?? before.c.kinds[kind])?.space;
    return home !== undefined && !isNew(kind) && input.held.has(heldIn(home, role));
  };
  const access = [
    // To whoever is given a role now, all of it is new but what they could do there already.
    ...[...(input.gives?.to ?? [])].flatMap(([given, some]): ReadonlyArray<Access> => {
      const who = some.some((one) => one.everyone)
        ? "Everyone, now and later,"
        : named(some.map((one) => one.name));
      const had = (some[0]?.has ?? []).filter((role) =>
        some.every((one) => one.has?.includes(role)),
      );
      const opens = accessOf(
        asOneRole(before, given, had),
        asOneRole(after, given, [given, ...had]),
        (role, kind) => role === given && after.c.kinds[kind]?.space === input.gives?.space,
        who,
      );
      const has = `${who} will have ${roleWord(given)}.`;
      return opens.length
        ? opens
        : [{ who, long: has, named: has, short: has, counts: false, steps: [] }];
    }),
    ...accessOf(before, after, holds),
  ];
  const stops = stopsOf(before, after, isNew, holds);
  const works = worksOf(
    input.before,
    input.after,
    (kind) =>
      Object.entries(before.c.roles).some(([role, grants]) => grants[kind] && holds(role, kind)),
    input.numbers,
  );
  const adds = addsOf(before, after, isNew, holds);
  const itself = (most?: number) =>
    itselfSays({
      ...input.naming,
      c: input.after.c,
      spaces: [...input.before.spaces],
      was: { c: input.before.c, holds: (role, space) => input.held.has(heldIn(space, role)) },
      most,
    });
  const asked = itself(ASKED);
  /** What people may do or see, lose, get and be stopped by; `said` are the steps `access` names. */
  const notices = (said: ReadonlySet<string>): ReadonlyArray<Line> => [
    ...must([...people, ...works.more, ...stops.more]),
    ...must([...stops.less, ...works.less]),
    ...stops.gone,
    ...must(lookOf(input.after, input.look)),
    ...adds.adds(said),
    ...lines(adds.hides),
    ...itself().map((say, at) => ({ say, short: asked[at]!, must: true })),
    ...must([...works.itself, ...acts]),
    ...lines(places),
    ...stops.stops,
    ...lines([...works.stops, ...works.how, ...totalsOf(input.before, input.after)]),
  ];
  const inside = [...stops.inside, ...works.inside, ...adds.inside];
  const toldSteps = new Set(access.flatMap((one) => one.steps));
  const [long, ...shorter] = waysOf(access);
  const most = notices(toldSteps);
  if (access.length || most.length) {
    const way = [long!, ...shorter].findIndex((who) => total([...who, ...people]) <= WHO);
    return {
      lines: [...long!, ...most.map((line) => line.say), ...inside],
      brief: brief(way, access, way === 0 ? most : notices(new Set()), inside.length > 0),
    };
  }
  if (inside.length) return { lines: inside, brief: brief(0, [], lines(inside), false) };
  const only = [
    worksAnew(input.before, input.after)
      ? "Changes how this works in a way this card can't name. Look at it first."
      : "Changes only words or how pages are laid out.",
  ];
  return { lines: only, brief: only };
}
