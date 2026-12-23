import { testsIn, walk, type C, type Def, type Node } from "../lang.ts";
import { asOffered, givesName, heldIn, isWhole, joined, widened } from "../roles.ts";
import { maySet } from "../sight.ts";
import { itselfSays, named } from "./can.ts";
import { cantSee, doesOn, hiddenOn, hiddenWords, moneyFirst } from "./roleWords.ts";
import { whichOf } from "./ruleWords.ts";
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
const LINES = 6;
const WORDS = 60;
/** Who sees what, and what they don't, may take this much of it before it is said shorter. */
const WHO = 90;
const REST = "Look at it first for the rest.";

/** What a role may newly see or do, with a shorter way to say it when the card is full. */
type Access = {
  readonly who: string;
  readonly long: string;
  /** Without what each may do, but with everything they see and don't. */
  readonly named: string;
  readonly short: string;
  /** Whether even the long way counts some of what stays hidden. */
  readonly counts: boolean;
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
  ReadonlyArray<{ readonly name: string; readonly everyone: boolean }>
>;
/** How a line names what the definition leaves open: the company's currency and its agent. */
export type Naming = { readonly home: string; readonly agent?: string | undefined };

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

const actWord = (def: Def, kind: string, act: string, which = "") =>
  `${["add", "edit", "reverse"].includes(act) ? act : moveWord(def, kind, act)} ${which}${manyOf(def, kind)}`;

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
      for (const act of grant.do)
        if (!was.do.has(act))
          acts.push(
            actWord(after.def, kind, act, isWhole(held, (one) => one.do.has(act)) ? "" : "some "),
          );
      const wider = widened(before.c.roles[role]![kind]!, held, [...saw], (see) =>
        meaningOf(after.c, see),
      );
      const further = wider.shows.filter((name) => exists(after, kind, name));
      if (further.length)
        fields.push(
          `${listed(further.map((name) => fieldWord(after.def, kind, name)))} on other ${many}`,
        );
      for (const act of wider.does) acts.push(actWord(after.def, kind, act, "other "));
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

/** What a rule tests, its words, and whether everyone it stops reads them. */
type RuleLine = readonly [test: string, say: string, tell: boolean | undefined];
const rulesOf = (def: Def, kind: string): ReadonlyArray<RuleLine> => {
  const held = def.kinds[kind];
  if (held === undefined) return [];
  const { unique, apart } = held;
  const asked = [
    ["add", held.only_if] as const,
    ...Object.entries(held.moves ?? {}).map(([move, { only_if }]) => [move, only_if] as const),
  ];
  return [
    ...Object.entries(held.rules ?? {}).map(
      ([name, rule]) => [`${name}:${rule.is}`, rule.say, rule.tell] as const,
    ),
    ...Object.entries(held.stages ?? {}).flatMap(([stage, one]) =>
      testsIn(one?.always, "always").map(
        ([name, test]) => [`always at ${stage} ${name}:${test.is}`, test.say, test.tell] as const,
      ),
    ),
    ...Object.entries(def.kinds).flatMap(([by, { stages }]) =>
      Object.entries(stages ?? {}).flatMap(([stage, one]) =>
        one?.closes?.of[kind] === undefined
          ? []
          : [
              [
                `closes at ${by} ${stage}:${JSON.stringify(one.closes)}`,
                one.closes.say,
                one.closes.tell,
              ] as const,
            ],
      ),
    ),
    ...asked.flatMap(([act, tests]) =>
      testsIn(tests, "only_if").map(
        ([, test]) => [`only_if:${act}:${test.is}`, test.say, test.tell] as const,
      ),
    ),
    ...(apart === undefined
      ? []
      : [
          [
            `apart:${JSON.stringify(apart)}`,
            apart.say ??
              `Two ${manyOf(def, kind)} with the same ${(apart.each ? either : listed)(
                (apart.by ?? apart.each ?? []).map((name) => fieldWord(def, kind, name)),
              )} can't overlap.`,
            apart.tell,
          ] as const,
        ]),
    ...(unique === undefined
      ? []
      : [
          [
            `unique:${JSON.stringify(unique)}`,
            (!Array.isArray(unique) && unique.say) ||
              `Two ${manyOf(def, kind)} can't have the same ${listed((Array.isArray(unique) ? unique : unique.fields).map((name) => fieldWord(def, kind, name)))}.`,
            !Array.isArray(unique) && unique.tell,
          ] as const,
        ]),
  ];
};

/** What people could do and no longer can, what is refused or let through now, and who hears why. */
function stopsOf(before: Side, after: Side, isNew: IsNew, holds: Holds) {
  const gone: string[] = [];
  const less: string[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    const many = manyOf(before.def, kind);
    if (now === undefined) {
      gone.push(`all ${many}`);
      continue;
    }
    for (const stage of Object.keys(was.stages ?? {}))
      if (now.stages?.[stage] === undefined)
        gone.push(`the step ${stageWord(before.def, kind, stage)} on ${many}`);
    for (const [move, { to }] of Object.entries(was.moves ?? {}))
      if (now.moves?.[move] === undefined && now.stages?.[to] !== undefined)
        gone.push(`“${moveWord(before.def, kind, move)}” on ${many}`);
    for (const [name, field] of Object.entries(was.fields))
      if (now.fields[name] === undefined && field !== undefined)
        gone.push(`${fieldWord(before.def, kind, name)} on ${many}`);
  }
  for (const [role, grants] of Object.entries(before.c.roles))
    for (const kind of Object.keys(grants)) {
      if (!holds(role, kind)) continue;
      const was = givenOn(before, role, kind)!;
      const now = givenOn(after, role, kind);
      const many = manyOf(before.def, kind);
      if (now === undefined) {
        less.push(`${roleWord(role)} will no longer see ${many}.`);
        continue;
      }
      const sees = visible(after, role, kind);
      const unseen = moneyFirst(before.c, kind, [...visible(before, role, kind)]).filter(
        (name) => !sees.has(name) && exists(after, kind, name),
      );
      if (unseen.length)
        less.push(
          `${roleWord(role)} will no longer see ${listed(unseen.map((name) => fieldWord(before.def, kind, name)))} on ${many}.`,
        );
      const fewer = widened(after.c.roles[role]![kind]!, grants[kind]!, [...sees], (see) =>
        meaningOf(before.c, see),
      );
      const partly = fewer.shows.filter((name) => exists(before, kind, name));
      if (partly.length)
        less.push(
          `${roleWord(role)} will no longer see ${listed(partly.map((name) => fieldWord(before.def, kind, name)))} on some ${many}.`,
        );
      if (fewer.does.length)
        less.push(
          `${roleWord(role)} can no longer ${listed(fewer.does.map((act) => actWord(before.def, kind, act, "some ")))}.`,
        );
      const acts = [...was.do].filter((act) => !now.do.has(act));
      if (acts.length)
        less.push(
          `${roleWord(role)} can no longer ${listed(acts.map((act) => actWord(before.def, kind, act)))}.`,
        );
    }
  const rules: string[] = [];
  const dropped: string[] = [];
  const reworked: string[] = [];
  const told: string[] = [];
  for (const kind of new Set([...Object.keys(after.def.kinds), ...Object.keys(before.def.kinds)])) {
    if (isNew(kind)) continue;
    const had = rulesOf(before.def, kind);
    const has = rulesOf(after.def, kind);
    const fresh = has.filter(([key]) => !had.some(([was]) => was === key));
    const old = had.filter(([key]) => !has.some(([now]) => now === key));
    const same = ([key]: RuleLine, [other]: RuleLine) =>
      key.slice(0, key.indexOf(":")) === other.slice(0, other.indexOf(":")) &&
      !key.startsWith("only_if:");
    for (const one of fresh)
      (old.some((was) => was[1] === one[1] || same(was, one)) ? reworked : rules).push(one[1]);
    for (const [key, say, tell] of has)
      if (tell && !had.some(([was, , before]) => was === key && before)) told.push(say);
    for (const one of old)
      if (!fresh.some((now) => now[1] === one[1] || same(now, one))) dropped.push(one[1]);
  }
  const quoted = (title: string, says: ReadonlyArray<string>) =>
    says.length ? [`${title}: ${says.map((say) => `“${say}”`).join(" ")}`] : [];
  return {
    more: quoted("Anyone stopped reads why, even about what they can't open", told),
    less,
    stops: [
      ...(gone.length ? [`Takes away ${listed(gone)}.`] : []),
      ...quoted(rules.length === 1 ? "New rule" : "New rules", rules),
      ...quoted("Stops different things", reworked),
      ...quoted("No longer stopped", dropped),
    ],
  };
}

/** What there is to fill in that wasn't there, and what only the rest of it adds. */
function addsOf(before: Side, after: Side, isNew: IsNew, holds: Holds) {
  const adds: string[] = [];
  const quiet: string[] = [];
  for (const [kind, now] of Object.entries(after.def.kinds)) {
    if (isNew(kind)) continue;
    const was = before.def.kinds[kind];
    const many = manyOf(after.def, kind);
    if (was === undefined) {
      adds.push(`Adds ${many}.`);
      continue;
    }
    const say = (names: ReadonlyArray<string>) =>
      names.length ? [`Adds ${listed(names)} to ${many}.`] : [];
    const fresh = Object.entries(now.fields).filter(([name]) => was.fields[name] === undefined);
    const words = (some: typeof fresh) => some.map(([name]) => fieldWord(after.def, kind, name));
    adds.push(...say(words(fresh.filter(([, field]) => !field.auto))));
    for (const [role, { [kind]: grants }] of Object.entries(after.c.roles)) {
      if (grants === undefined || givenOn(before, role, kind) === undefined) continue;
      const hidden = hiddenOn(after.c, kind, grants).filter((name) => !exists(before, kind, name));
      if (hidden.length && holds(role, kind))
        adds.push(
          cantSee([`${hiddenWords(after.c, kind, hidden, []).hides} on ${many}`], roleWord(role)),
        );
    }
    quiet.push(
      ...say([
        ...words(fresh.filter(([, field]) => field.auto)),
        ...Object.keys(now.values ?? {})
          .filter((name) => was.values?.[name] === undefined)
          .map((name) => fieldWord(after.def, kind, name)),
        ...Object.keys(now.stages ?? {})
          .filter((stage) => was.stages?.[stage] === undefined)
          .map((stage) => `the step ${stageWord(after.def, kind, stage)}`),
        ...Object.keys(now.moves ?? {})
          .filter((move) => was.moves?.[move] === undefined)
          .map((move) => `“${moveWord(after.def, kind, move)}”`),
      ]),
    );
  }
  return { adds, quiet };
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
function worksOf(before: Side, after: Side, numbers: Numbers = new Map()) {
  const more: string[] = [];
  const less: string[] = [];
  const how: string[] = [];
  for (const [kind, was] of Object.entries(before.def.kinds)) {
    const now = after.def.kinds[kind];
    if (now === undefined) continue;
    const many = manyOf(after.def, kind);
    const unposted = was.posted === true && !now.posted;
    const untapped = Object.entries(was.fields).flatMap(([name, field]) =>
      field.tap && now.fields[name] && !now.fields[name].tap ? [name] : [],
    );
    const alone = [
      ...Object.entries(was.moves ?? {})
        .filter(([move, one]) => one.tap && now.moves?.[move] && !now.moves[move].tap)
        .map(([move]) => moveWord(after.def, kind, move)),
      ...(untapped.length
        ? [`set ${listed(untapped.map((name) => fieldWord(after.def, kind, name)))} on ${many}`]
        : []),
      // Money that is posted waits for a person each time it is added.
      ...(unposted && Object.values(before.c.kinds[kind]!.fields).some(({ ty }) => ty.t === "money")
        ? [`add ${many}`]
        : []),
    ];
    if (alone.length) more.push(`An agent may now do this without a person: ${listed(alone)}.`);
    const stays = (stage: string) => now.stages?.[stage] !== undefined;
    const unlocked = Object.entries(was.stages ?? {}).flatMap(([stage, one]) =>
      one?.locks && stays(stage) && !now.stages![stage]?.locks ? [stage] : [],
    );
    const loose = [
      ...(unposted ? [many] : []),
      ...(unlocked.length
        ? [`${many} at ${listed(unlocked.map((stage) => stageWord(after.def, kind, stage)))}`]
        : []),
    ];
    if (loose.length) more.push(`${capital(listed(loose))} can now be changed or removed.`);
    const steps = Object.entries(was.moves ?? {})
      .filter(([move, had]) => {
        const has = now.moves?.[move];
        // A step that is there on one side only is said on its own, with every move that led there.
        const both = (stage: string) => stays(stage) && was.stages?.[stage] !== undefined;
        const bare = (one: typeof had) => ({
          ...one,
          from: one.from.filter(both).toSorted(),
          only_if: undefined,
          tap: undefined,
          asks: undefined,
          asked: one.asks,
        });
        return has !== undefined && doing(bare(had)) !== doing(bare(has));
      })
      .map(([move]) => `“${moveWord(after.def, kind, move)}”`);
    if (steps.length)
      how.push(
        `${listed(steps)} ${steps.length === 1 ? "does" : "do"} something different on ${many}.`,
      );
    const fields = Object.entries(was.fields)
      .filter(([name, field]) => {
        const has = now.fields[name];
        const { tap: _, ...rest } = field;
        if (!has || doing(untapped.includes(name) ? rest : field) === doing(has)) return false;
        if (!numbers.has(`${kind}.${name}`)) return true;
        return doing({ ...rest, pattern: "" }) !== doing({ ...has, pattern: "" });
      })
      .map(([name]) => fieldWord(after.def, kind, name));
    for (const name of Object.keys(was.fields)) {
      const next = numbers.get(`${kind}.${name}`);
      if (next !== undefined)
        how.push(`The next ${fieldWord(after.def, kind, name)} on ${many} is ${next}.`);
    }
    if (fields.length)
      how.push(
        `Changes how ${listed(fields)} ${fields.length === 1 ? "is" : "are"} filled in on ${many}.`,
      );
    const values = Object.keys(before.c.kinds[kind]?.values ?? {})
      .filter((name) => {
        const [had, has] = [before.c.kinds[kind]!.values[name], after.c.kinds[kind]?.values[name]];
        return had && has && meaningOf(before.c, had.node) !== meaningOf(after.c, has.node);
      })
      .map((name) => fieldWord(after.def, kind, name));
    if (values.length) how.push(`Works out ${listed(values)} on ${many} differently.`);
    if (was.done !== now.done) {
      const { done } = after.c.kinds[kind]!;
      const which = done && whichOf(after.c, kind, done);
      how.push(
        which?.length === 1 && which[0]!.those !== "" && which[0]!.except === undefined
          ? `Only ${many} ${which[0]!.those} now count as finished.`
          : `Changes when ${many} are finished.`,
      );
    }
    if (was.waits !== undefined && now.waits === undefined)
      how.push(`No longer reminds people about ${many}.`);
    else if (was.waits !== undefined && doing(was.waits) !== doing(now.waits))
      how.push(`Changes who is reminded about ${many}, or when.`);
    // Following fewer records opens more, which the lines on access say.
    const [followed, follows] = [before.c.kinds[kind]!.follows, after.c.kinds[kind]!.follows];
    if (follows.some((link) => !followed.includes(link)))
      less.push(
        `Hides ${many} from anyone who can't open their ${listed(follows.map((link) => fieldWord(after.def, kind, link)))}.`,
      );
    const both = Object.keys(was.stages ?? {}).filter(
      (stage) => stays(stage) && !unlocked.includes(stage),
    );
    const rest = ({ currency, posted, prints, repeats, same, stages }: typeof was) =>
      doing({
        currency,
        posted: unposted || posted,
        prints,
        repeats,
        same,
        locks: both.map((one) => stages?.[one]),
      });
    if (rest(was) !== rest(now)) how.push(`Changes how ${many} are kept.`);
  }
  return { more, less, how };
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

function totalsOf(before: Side, after: Side) {
  const added: string[] = [];
  const changed: string[] = [];
  for (const [name, figure] of Object.entries(after.c.figures)) {
    const was = before.c.figures[name];
    if (was === undefined) {
      if (before.spaces.has(name.slice(0, name.indexOf("__"))))
        added.push(figureWord(after.c, name));
    } else if (meaningOf(before.c, was.node) !== meaningOf(after.c, figure.node))
      changed.push(figureWord(after.c, name));
  }
  const gone = Object.keys(before.c.figures)
    .filter((name) => after.c.figures[name] === undefined)
    .map((name) => figureWord(before.c, name));
  const say = (title: string, names: ReadonlyArray<string>) =>
    names.length ? [`${title}: ${listed(names)}.`] : [];
  return {
    how: [...say("Worked out differently", changed), ...say("No longer shown", gone)],
    quiet: say("New totals", added),
  };
}

const lookOf = (after: Side, look: ReadonlyArray<NeedsLook>): ReadonlyArray<string> =>
  look.map(({ kind, count, why }) =>
    count === 1
      ? `1 ${oneOf(after.def, kind)} needs a look: ${why}.`
      : `${count} ${manyOf(after.def, kind)} need a look: ${why}.`,
  );

const total = (lines: ReadonlyArray<string>) =>
  lines.reduce((sum, line) => sum + wordCount(line), 0);

/**
 * As much as a chat card holds, in order. Who sees or does more is always there, every role by name;
 * whatever else is left out is under "Look at it first".
 */
function brief(
  access: ReadonlyArray<Access>,
  people: ReadonlyArray<string>,
  others: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const ways = [
    access.map((say) => say.long),
    access.map((say) => say.named),
    access.map((say) => say.short),
    [`${listed(access.map((say) => say.who))} will see or do more.`],
  ];
  const way = access.length ? ways.findIndex((lines) => total([...lines, ...people]) <= WHO) : 0;
  const lines = [...ways.at(way)!, ...people];
  let cut = way !== 0 || access.some((say) => say.counts);
  for (const line of others) {
    const left = WORDS - total(lines);
    if (lines.length < LINES && wordCount(line) <= left) {
      lines.push(line);
      continue;
    }
    // The next most important is named as far as it goes.
    if (lines.length < LINES && left > 5)
      lines.push(`${line.split(/\s+/).slice(0, left).join(" ")}…`);
    cut = true;
    break;
  }
  return cut ? [...lines, REST] : lines;
}

/** The number each serial field, as "kind.field", gives next where its pattern changed. */
type Numbers = ReadonlyMap<string, string>;

/** What people will notice once this is live, worst first: all of it, and what of it a chat card holds. */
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
    // To whoever is given a role now, all of it is new.
    ...[...(input.gives?.to ?? [])].flatMap(([given, some]): ReadonlyArray<Access> => {
      const who = some.some((one) => one.everyone)
        ? "Everyone, now and later,"
        : named(some.map((one) => one.name));
      const none = { ...before, c: { ...before.c, roles: {} } };
      const opens = accessOf(
        none,
        after,
        (role, kind) => role === given && after.c.kinds[kind]?.space === input.gives?.space,
        who,
      );
      const has = `${who} will have ${roleWord(given)}.`;
      return opens.length ? opens : [{ who, long: has, named: has, short: has, counts: false }];
    }),
    ...accessOf(before, after, holds),
  ];
  const stops = stopsOf(before, after, isNew, holds);
  const works = worksOf(input.before, input.after, input.numbers);
  const totals = totalsOf(input.before, input.after);
  const { adds, quiet } = addsOf(before, after, isNew, holds);
  const itself = itselfSays({
    ...input.naming,
    c: input.after.c,
    spaces: [...input.before.spaces],
    was: { c: input.before.c, holds: (role, space) => input.held.has(heldIn(space, role)) },
  });
  const others = [
    ...works.more,
    ...stops.more,
    ...stops.less,
    ...works.less,
    ...stops.stops,
    ...lookOf(input.after, input.look),
    ...works.how,
    ...totals.how,
    ...itself,
    ...acts,
    ...places,
    ...adds,
  ];
  const said = [...access.map((say) => say.long), ...people, ...others];
  if (said.length) return { lines: said, brief: brief(access, people, others) };
  const rest = [...quiet, ...totals.quiet];
  if (rest.length) return { lines: rest, brief: brief([], [], rest) };
  const only = [
    worksAnew(input.before, input.after)
      ? "Changes how this works in a way this card can't name. Look at it first."
      : "Changes only words or how pages are laid out.",
  ];
  return { lines: only, brief: only };
}
