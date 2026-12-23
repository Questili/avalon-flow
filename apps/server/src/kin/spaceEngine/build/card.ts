import {
  formatKinWhen,
  KIN_TEXT_LOCALE,
  kinCurrency,
  type KinEnginePublishCard,
} from "@t3tools/contracts";

import type { Automation } from "../automations.ts";
import { testsIn, walk, type C, type Def, type Node } from "../lang.ts";
import { asOffered, givesName, isWhole, joined, widened } from "../roles.ts";
import { maySet } from "../sight.ts";
import { shortHash } from "../../shortHash.ts";
import { treeOf } from "./body.ts";
import { automationLine } from "./can.ts";
import { stepsIn } from "./played.ts";
import {
  amountText,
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

const LINES = 5;
const WORDS = 40;
/** Who sees what is the one thing nobody should have to guess, so its own card gets more room. */
const ACCESS_WORDS = 70;

/** One thing to say, with a shorter way to say it when the card is full. */
export type Say = { readonly long: string; readonly short: string };
type Access = Say & { readonly who?: string };
/** In the order an owner should read them. */
type Said = {
  readonly access: ReadonlyArray<Access>;
  readonly adds: ReadonlyArray<Say>;
  readonly people: ReadonlyArray<Say>;
  readonly stops: ReadonlyArray<Say>;
  readonly sends: ReadonlyArray<Say>;
  readonly totals: ReadonlyArray<Say>;
  readonly look: ReadonlyArray<Say>;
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
/** How a line names what the definition leaves open: the company's currency and its agent. */
export type Naming = { readonly home: string; readonly agent?: string | undefined };

// A day has no zone: noon UTC names the same day everywhere.
const dayText = (day: string) =>
  formatKinWhen(Date.parse(`${day}T12:00:00Z`), "dayYear", {
    zone: "UTC",
    locale: KIN_TEXT_LOCALE,
  });
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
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

/** The amounts a role isn't shown on records it opens, or only on some: what an owner most wants to be sure of. */
const withheld = (side: Side, role: string, kind: string): string => {
  const shown = visible(side, role, kind);
  const { fields, values } = side.c.kinds[kind]!;
  const amounts = [...Object.keys(fields), ...Object.keys(values)].filter(
    (name) => typeOf(side.c, kind, name)?.t === "money",
  );
  const say = (names: ReadonlyArray<string>) =>
    names.map((name) => fieldWord(side.def, kind, name));
  const none = say(amounts.filter((name) => !shown.has(name)));
  const partly = say(
    amounts.filter(
      (name) => shown.has(name) && !isWhole(side.c.roles[role]![kind]!, givesName(name)),
    ),
  );
  const said = [
    ...(none.length ? [`but not ${either(none)}`] : []),
    ...(partly.length ? [`${listed(partly)} only on some`] : []),
  ];
  return said.length ? ` (${said.join(", ")})` : "";
};

/** Who sees or does more than today, one entry for each role. */
function accessOf(before: Side | undefined, after: Side): ReadonlyArray<Access> {
  const out: Access[] = [];
  for (const [role, grants] of Object.entries(after.c.roles)) {
    const all: string[] = [];
    const some: string[] = [];
    const fields: string[] = [];
    const acts: string[] = [];
    for (const [kind, held] of Object.entries(grants)) {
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
        (every ? all : some).push(`${many}${withheld(after, role, kind)}`);
        continue;
      }
      if (opensMore(before!, after, role, kind))
        if (every) all.push(many);
        else some.push(`other ${many}`);
      const saw = visible(before!, role, kind);
      const more = [...visible(after, role, kind)].filter(
        (name) =>
          !saw.has(name) &&
          (exists(before!, kind, name) || typeOf(after.c, kind, name)?.t === "money"),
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
      const wider = widened(before!.c.roles[role]![kind]!, held, [...saw], (see) =>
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
    const who = roleWord(role);
    const kinds = [
      ...(all.length ? [`all ${listed(all)}`] : []),
      ...(some.length ? [`some ${listed(some)}`] : []),
    ];
    out.push({
      who,
      long: `${[
        ...(sees.length ? [`${who} will see ${listed(sees)}`] : []),
        ...(acts.length ? [`${sees.length ? "and " : `${who} `}can ${listed(acts)}`] : []),
      ].join(" ")}.`,
      short: kinds.length
        ? `${who} will see ${listed([...kinds, ...(fields.length ? ["more details"] : [])])}.`
        : `${who} will ${sees.length ? "see" : "do"} more here.`,
    });
  }
  const fresh = Object.keys(after.c.kinds).filter((kind) => before?.c.kinds[kind] === undefined);
  if (!out.length && fresh.length)
    out.push({
      long: `Only owners will see ${listed(fresh.map((kind) => manyOf(after.def, kind)))}.`,
      short: "Only owners will see what is new.",
    });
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

/** What people could do and no longer can, then what is newly refused. */
function stopsOf(before: Side | undefined, after: Side): ReadonlyArray<Say> {
  const gone: string[] = [];
  const rules: string[] = [];
  for (const [kind, was] of Object.entries(before?.def.kinds ?? {})) {
    const now = after.def.kinds[kind];
    const many = manyOf(before!.def, kind);
    if (now === undefined) {
      gone.push(`all ${many}`);
      continue;
    }
    for (const stage of Object.keys(was.stages ?? {}))
      if (now.stages?.[stage] === undefined)
        gone.push(`the step ${stage.replace(/_/g, " ")} on ${many}`);
    for (const [name, field] of Object.entries(was.fields))
      if (now.fields[name] === undefined && field !== undefined)
        gone.push(`${fieldWord(before!.def, kind, name)} on ${many}`);
  }
  const lost: string[] = [];
  for (const [role, grants] of Object.entries(before?.c.roles ?? {}))
    for (const kind of Object.keys(grants)) {
      const was = givenOn(before, role, kind)!;
      const now = givenOn(after, role, kind);
      const many = manyOf(before!.def, kind);
      if (now === undefined) {
        lost.push(`${roleWord(role)} will no longer see ${many}.`);
        continue;
      }
      const sees = visible(after, role, kind);
      const unseen = [...visible(before!, role, kind)].filter(
        (name) => !sees.has(name) && exists(after, kind, name),
      );
      if (unseen.length)
        lost.push(
          `${roleWord(role)} will no longer see ${listed(unseen.map((name) => fieldWord(before!.def, kind, name)))} on ${many}.`,
        );
      const fewer = widened(after.c.roles[role]![kind]!, grants[kind]!, [...sees], (see) =>
        meaningOf(before!.c, see),
      );
      const partly = fewer.shows.filter((name) => exists(before!, kind, name));
      if (partly.length)
        lost.push(
          `${roleWord(role)} will no longer see ${listed(partly.map((name) => fieldWord(before!.def, kind, name)))} on some ${many}.`,
        );
      if (fewer.does.length)
        lost.push(
          `${roleWord(role)} can no longer ${listed(fewer.does.map((act) => actWord(before!.def, kind, act, "some ")))}.`,
        );
      const acts = [...was.do].filter((act) => !now.do.has(act));
      if (acts.length)
        lost.push(
          `${roleWord(role)} can no longer ${listed(acts.map((act) => actWord(before!.def, kind, act)))}.`,
        );
    }
  const dropped: string[] = [];
  const reworked: string[] = [];
  const told: string[] = [];
  for (const kind of new Set([
    ...Object.keys(after.def.kinds),
    ...Object.keys(before?.def.kinds ?? {}),
  ])) {
    const had = before ? rulesOf(before.def, kind) : [];
    const has = rulesOf(after.def, kind);
    const fresh = has.filter(([key]) => !had.some(([was]) => was === key));
    const gone = had.filter(([key]) => !has.some(([now]) => now === key));
    const same = ([key]: RuleLine, [other]: RuleLine) =>
      key.slice(0, key.indexOf(":")) === other.slice(0, other.indexOf(":")) &&
      !key.startsWith("only_if:");
    for (const one of fresh)
      (gone.some((was) => was[1] === one[1] || same(was, one)) ? reworked : rules).push(one[1]);
    for (const [key, say, tell] of has)
      if (tell && !had.some(([was, , before]) => was === key && before)) told.push(say);
    for (const one of gone)
      if (!fresh.some((now) => now[1] === one[1] || same(now, one))) dropped.push(one[1]);
  }
  const quoted = (says: ReadonlyArray<string>) => says.map((say) => `“${say}”`).join(" ");
  return [
    ...(dropped.length
      ? [
          {
            long: `No longer stopped: ${quoted(dropped)}`,
            short: `Drops ${plural(dropped.length, "rule")}.`,
          },
        ]
      : []),
    ...(reworked.length
      ? [
          {
            long: `Stops different things: ${quoted(reworked)}`,
            short: `Changes ${plural(reworked.length, "rule")}.`,
          },
        ]
      : []),
    ...(gone.length
      ? [
          {
            long: `Takes away ${listed(gone)}.`,
            short: `Takes away ${plural(gone.length, "part")}.`,
          },
        ]
      : []),
    ...lost.map((long) => ({ long, short: long })),
    ...(rules.length
      ? [
          {
            long: `${rules.length === 1 ? "New rule" : "New rules"}: ${quoted(rules)}`,
            short: `Adds ${plural(rules.length, "rule")}.`,
          },
        ]
      : []),
    ...(told.length
      ? [
          {
            long: `Anyone stopped reads why, even about what they can't open: ${quoted(told)}`,
            short: `Tells anyone stopped by ${plural(told.length, "rule")} why.`,
          },
        ]
      : []),
  ];
}

/** What people will find that wasn't there. A company's first Spaces are all new, so say nothing. */
function addsOf(before: Side | undefined, after: Side): ReadonlyArray<Say> {
  if (before === undefined) return [];
  const added: string[] = [];
  const onto: string[] = [];
  for (const [kind, now] of Object.entries(after.def.kinds)) {
    const was = before.def.kinds[kind];
    const many = manyOf(after.def, kind);
    if (was === undefined) {
      added.push(many);
      continue;
    }
    const names = [
      ...Object.keys(now.fields).filter((name) => was.fields[name] === undefined),
      ...Object.keys(now.values ?? {}).filter((name) => was.values?.[name] === undefined),
    ].map((name) => fieldWord(after.def, kind, name));
    const steps = Object.keys(now.stages ?? {})
      .filter((stage) => was.stages?.[stage] === undefined)
      .map((stage) => `the step ${stage.replace(/_/g, " ")}`);
    if (names.length + steps.length) onto.push(`Adds ${listed([...names, ...steps])} to ${many}.`);
  }
  const lines = [...(added.length ? [`Adds ${listed(added)}.`] : []), ...onto];
  return lines.map((long) => ({ long, short: long }));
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
function worksOf(before: Side | undefined, after: Side): ReadonlyArray<Say> {
  if (before === undefined) return [];
  const out: Say[] = [];
  const say = (long: string, short = long) => out.push({ long, short });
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
    if (alone.length) say(`An agent may now do this without a person: ${listed(alone)}.`);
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
    if (loose.length) say(`${capital(listed(loose))} can now be changed or removed.`);
    const steps = [...new Set([...Object.keys(was.moves ?? {}), ...Object.keys(now.moves ?? {})])]
      .filter((move) => {
        const [had, has] = [was.moves?.[move], now.moves?.[move]];
        // A step that is going away is said on its own, with every move that led there.
        if (had && !has && !stays(had.to)) return false;
        const bare = (one: typeof had) =>
          one && {
            ...one,
            from: one.from.filter(stays).toSorted(),
            only_if: undefined,
            tap: undefined,
            asks: undefined,
            asked: one.asks,
          };
        return doing(bare(had)) !== doing(bare(has));
      })
      .map((move) => moveWord(now.moves?.[move] ? after.def : before.def, kind, move));
    if (steps.length)
      say(`Changes how ${many} move: ${listed(steps)}.`, `Changes how ${many} move.`);
    const fields = Object.entries(was.fields)
      .filter(([name, field]) => {
        const has = now.fields[name];
        const { tap: _, ...rest } = field;
        return has && doing(untapped.includes(name) ? rest : field) !== doing(has);
      })
      .map(([name]) => fieldWord(after.def, kind, name));
    if (fields.length)
      say(
        `Changes how ${listed(fields)} ${fields.length === 1 ? "is" : "are"} filled in on ${many}.`,
        `Changes ${plural(fields.length, "field")} on ${many}.`,
      );
    const values = Object.keys(before.c.kinds[kind]?.values ?? {})
      .filter((name) => {
        const [had, has] = [before.c.kinds[kind]!.values[name], after.c.kinds[kind]?.values[name]];
        return had && has && meaningOf(before.c, had.node) !== meaningOf(after.c, has.node);
      })
      .map((name) => fieldWord(after.def, kind, name));
    if (values.length)
      say(
        `Works out ${listed(values)} on ${many} differently.`,
        `Works out ${plural(values.length, "value")} on ${many} differently.`,
      );
    if (was.done !== now.done) say(`Changes when ${many} are finished.`);
    if (was.waits !== undefined && now.waits === undefined)
      say(`No longer reminds people about ${many}.`);
    // Following fewer records opens more, which the lines on access say.
    const [followed, follows] = [before.c.kinds[kind]!.follows, after.c.kinds[kind]!.follows];
    if (follows.some((link) => !followed.includes(link)))
      say(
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
    if (rest(was) !== rest(now)) say(`Changes how ${many} are kept.`);
  }
  return out;
}

/** The definition without its labels, pages and stories: two that match here work the same. */
const workings = ({ def }: Side) =>
  doing({ ...def, screens: undefined, examples: undefined }, new Set([...WORDS_ONLY].slice(0, -1)));

/** Whether anything but words, pages and examples is different. */
export const worksAnew = (before: Side, after: Side) => workings(before) !== workings(after);

function sendsOf(before: Side | undefined, after: Side): ReadonlyArray<Say> {
  const kinds: string[] = [];
  for (const kind of Object.keys(after.def.kinds)) {
    const waits = treeOf(after.def.kinds[kind]).waits;
    const had = before === undefined ? undefined : treeOf(before.def.kinds[kind]).waits;
    if (waits !== undefined && JSON.stringify(waits) !== JSON.stringify(had)) kinds.push(kind);
  }
  if (!kinds.length) return [];
  const about = listed(kinds.map((kind) => manyOf(after.def, kind)));
  return [
    {
      long: `Reminds people about ${about} waiting on them.`,
      short: `Reminds people about ${about}.`,
    },
  ];
}

/** What a live company starts, stops or does differently by itself. A first Space's are all under it. */
function itselfOf(before: Side | undefined, after: Side, naming: Naming): ReadonlyArray<Say> {
  if (before === undefined) return [];
  const key = (one: Automation) => `${one.space}.${one.name}`;
  const does = ({ when, does }: Automation) => JSON.stringify([when, does]);
  const had = new Map(before.c.automations.map((one) => [key(one), one]));
  const has = new Map(after.c.automations.map((one) => [key(one), one]));
  const line = (side: Side, one: Automation) =>
    automationLine(side.c, one, naming.home, naming.agent);
  const group = (title: string, short: string, side: Side, some: ReadonlyArray<Automation>) =>
    some.length === 0
      ? []
      : [
          {
            long: `${title}: ${some.map((one) => line(side, one)).join(" ")}`,
            short: `${short} ${plural(some.length, "thing")} it does by itself.`,
          },
        ];
  // A Space that is new says all it does by itself below these lines.
  return [
    ...group(
      "New by itself",
      "Adds",
      after,
      [...has.values()].filter((one) => !had.has(key(one)) && before.spaces.has(one.space)),
    ),
    ...group(
      "Different by itself",
      "Changes",
      after,
      [...has.values()].filter((one) => {
        const was = had.get(key(one));
        return was !== undefined && does(was) !== does(one);
      }),
    ),
    ...group(
      "No longer by itself",
      "Stops",
      before,
      [...had.values()].filter((one) => !has.has(key(one))),
    ),
  ];
}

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

function totalsOf(before: Side | undefined, after: Side): ReadonlyArray<Say> {
  const added: string[] = [];
  const changed: string[] = [];
  for (const [name, figure] of Object.entries(after.c.figures)) {
    const was = before?.c.figures[name];
    if (was === undefined) added.push(figureWord(after.c, name));
    else if (meaningOf(before!.c, was.node) !== meaningOf(after.c, figure.node))
      changed.push(figureWord(after.c, name));
  }
  const gone = Object.keys(before?.c.figures ?? {})
    .filter((name) => after.c.figures[name] === undefined)
    .map((name) => figureWord(before!.c, name));
  return [
    ...(changed.length
      ? [
          {
            long: `Worked out differently: ${listed(changed)}.`,
            short: `Changes ${plural(changed.length, "total")}.`,
          },
        ]
      : []),
    ...(gone.length
      ? [
          {
            long: `No longer shown: ${listed(gone)}.`,
            short: `Drops ${plural(gone.length, "total")}.`,
          },
        ]
      : []),
    ...(added.length
      ? [
          {
            long: `New totals: ${listed(added)}.`,
            short: `Adds ${plural(added.length, "total")}.`,
          },
        ]
      : []),
  ];
}

const lookOf = (after: Side, look: ReadonlyArray<NeedsLook>): ReadonlyArray<Say> =>
  look.map(({ kind, count, why }) => {
    const what = count === 1 ? oneOf(after.def, kind) : manyOf(after.def, kind);
    return {
      long: `${count} ${what} ${count === 1 ? "needs" : "need"} a look: ${why}.`,
      short: `${count} ${what} ${count === 1 ? "needs" : "need"} a look.`,
    };
  });

const total = (lines: ReadonlyArray<string>) =>
  lines.reduce((sum, line) => sum + wordCount(line), 0);
const oneLine = (says: ReadonlyArray<Say>, which: keyof Say) =>
  says.map((say) => say[which]).join(" ");

/** The groups as lines in order, the least important shortened first until the card fits. */
function fitted(groups: ReadonlyArray<ReadonlyArray<Say>>, words = WORDS): ReadonlyArray<string> {
  const lines = groups.map((says) => oneLine(says, "long"));
  for (let at = lines.length - 1; at >= 0 && total(lines) > words; at -= 1)
    lines[at] = oneLine(groups[at]!, "short");
  return lines;
}
const fits = (lines: ReadonlyArray<string>, words = WORDS) =>
  lines.length <= LINES && total(lines) <= words;

/** Every role on its own line; past the limit, all are named and the draft shows the detail. */
function accessCard(
  access: ReadonlyArray<Access>,
  people: ReadonlyArray<Say>,
): ReadonlyArray<string> {
  const lines = fitted(
    [...access, ...people].map((say) => [say]),
    ACCESS_WORDS,
  );
  if (fits(lines, ACCESS_WORDS)) return lines;
  const who = access.map((say) => say.who ?? say.short);
  return [
    `${who.length} roles will see or do more: ${listed(who)}.`,
    ...(people.length ? [oneLine(people, "short")] : []),
  ];
}

/** One card, or two when it can't all be said at once: who sees more comes first, on its own. */
export function cardLines(input: {
  readonly before: Side | undefined;
  readonly after: Side;
  readonly look: ReadonlyArray<NeedsLook>;
  /** Who gets a role from this, or that nobody has one. */
  readonly people?: ReadonlyArray<Say>;
  /** Spaces it moves in or takes out. */
  readonly places?: ReadonlyArray<Say>;
  readonly naming: Naming;
}): ReadonlyArray<ReadonlyArray<string>> {
  const byRole = (side: Side): Side => ({ ...side, c: asOffered(side.c) });
  const before = input.before && byRole(input.before);
  const after = byRole(input.after);
  const said: Said = {
    access: accessOf(before, after),
    adds: [...(input.places ?? []), ...addsOf(input.before, input.after)],
    people: input.people ?? [],
    stops: [...stopsOf(before, after), ...worksOf(input.before, input.after)],
    sends: [
      ...sendsOf(input.before, input.after),
      ...itselfOf(input.before, input.after, input.naming),
    ],
    totals: totalsOf(input.before, input.after),
    look: lookOf(input.after, input.look),
  };
  const others = [said.adds, said.stops, said.sends, said.totals, said.look].filter(
    (says) => says.length,
  );
  const opens = [...said.access, ...said.people];
  const groups = [opens, ...others].filter((says) => says.length);
  if (!groups.length)
    return [
      [
        input.before !== undefined && worksAnew(input.before, input.after)
          ? "Changes how this works in a way this card can't name. Look at it first."
          : "Changes only words or how pages are laid out.",
      ],
    ];
  const whole = groups.map((says) => oneLine(says, "long"));
  if (fits(whole)) return [whole];
  const who = opens.length ? [accessCard(said.access, said.people)] : [];
  return [...who, ...(others.length ? [fitted(others)] : [])];
}

type Question = NonNullable<KinEnginePublishCard["question"]> & { readonly right: string };

const shuffled = (answers: ReadonlyArray<string>, seed: string) =>
  [...answers].sort((a, b) =>
    shortHash(`${seed}\0${a}`, 12).localeCompare(shortHash(`${seed}\0${b}`, 12)),
  );

type Asking = {
  readonly ask: string;
  readonly value: number;
  readonly money: boolean;
  readonly numbers: ReadonlyArray<number>;
  /** How many facts the owner has to hold in mind to work it out. */
  readonly facts: number;
  /** The story's own sentence says the answer, so the question leaves that sentence out. */
  readonly told: boolean;
  /** Which of the stories it is from, in the order they were written. The owner's own comes first. */
  readonly story: number;
};
type Story = NonNullable<Def["examples"]>[number];

/** Written by the check, to be pasted: its records are named by the counter, and no owner has read it. */
const isCheckers = ({ say, steps }: Story) => {
  const added = steps.flatMap(stepsIn).filter((step) => typeof step.add === "string");
  return (
    /^Settles [\w.]+$|^\w+ at \w+ is (?:not )?finished$/.test(say.trim()) ||
    (added.length > 0 &&
      added.every((step) => new RegExp(`^${String(step.add)}_\\d+$`).test(String(step.as))))
  );
};
/** It is about records of another Space, which this one only reads. */
const isElsewhere = (def: Def, { steps }: Story) => {
  const added = steps
    .flatMap(stepsIn)
    .flatMap((step) => (typeof step.add === "string" ? [step.add] : []));
  return !added.some((kind) => Object.hasOwn(def.kinds, kind));
};

const numbersIn = (text: string) =>
  new Set((text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((one) => Number(one.replaceAll(",", ""))));

const writtenIn = (home: string) => (value: number, money: boolean) =>
  money ? amountText(Math.round(value * 10 ** kinCurrency(home).decimals), home) : String(value);

/** Every number an example expects, each with the facts that lead to it. */
function askings(
  def: Def,
  c: C,
  example: Story,
  written: ReturnType<typeof writtenIn>,
  story: number,
) {
  const out: Asking[] = [];
  const steps = example.steps.flatMap(stepsIn);
  // Its amounts would be shown in the company's own currency, which isn't what they are in.
  if (steps.some((step) => treeOf(step.with).currency !== undefined)) return out;
  const made = new Map<string, { kind: string; with: Record<string, unknown> }>();
  const numbers = new Set<number>();
  const facts: string[] = Object.entries(treeOf(example.company)).map(
    ([name, value]) => `The company's ${name.replaceAll("_", " ")}: ${[value].flat().join(", ")}.`,
  );
  const momentText = (value: string) =>
    `${dayText(value.slice(0, 10))}${value.length > 10 ? ` at ${value.slice(11, 16)}` : ""}`;
  // Whether something is late, or falls in this month, can't be told without the story's own day.
  let dated = false;
  const nameOf = (as: string): string => {
    const record = made.get(as);
    if (record === undefined) return as;
    const said = (c.kinds[record.kind]?.title ?? []).flatMap((name) => {
      const title = record.with[name];
      if (typeof title !== "string") return [];
      if (title !== as && made.has(title)) return [nameOf(title)];
      return [typeOf(c, record.kind, name)?.t === "person" ? capital(title) : title];
    });
    return said.join(" · ") || `the ${oneOf(c.def, record.kind)}`;
  };
  for (const step of steps) {
    if (step.day !== undefined) {
      dated = true;
      facts.push(`It is now ${momentText(String(step.day))}.`);
      continue;
    }
    const given = treeOf(step.with);
    // On a move, `as` names what comes of it and not the record it is about.
    const as = String(
      step.add === undefined ? (step.edit ?? step.move ?? step.reverse ?? "") : (step.as ?? ""),
    );
    if (typeof step.add === "string") made.set(as, { kind: step.add, with: { ...given } });
    const kind = made.get(as)?.kind;
    if (kind !== undefined) {
      // What the app fills in on its own is told too, or nobody could work the answer out.
      const begun =
        step.add === undefined
          ? []
          : Object.values(c.kinds[kind]?.fields ?? {}).flatMap(({ name, ty, start }) =>
              start?.op === "lit" && start.v !== 0 && ty.t === "num" && !(name in given)
                ? [[name, start.v] as const]
                : [],
            );
      const said = [...Object.entries(given), ...begun].flatMap(([name, value]) => {
        const type = typeOf(c, kind, name)?.t;
        const word = fieldWord(c.def, kind, name);
        if (value === null) return [`${word} cleared`];
        if (type === "person" && !c.kinds[kind]?.title.includes(name))
          return [`${word} ${capital(String(value))}`];
        if (typeof value === "string" && made.has(value) && !c.kinds[kind]?.title.includes(name)) {
          const title = nameOf(value);
          return [`${word} ${title}`];
        }
        if (Array.isArray(value)) {
          const all = value.map((one) =>
            made.has(String(one)) ? nameOf(String(one)) : capital(String(one)),
          );
          return type === "files" || all.length === 0 ? [] : [`${word} ${listed(all)}`];
        }
        if (type === "date") dated = true;
        if (typeof value !== "number")
          return type === "date"
            ? [`${word} ${momentText(String(value))}`]
            : type === "choice"
              ? [`${word} ${String(value)}`]
              : [];
        numbers.add(value);
        return type === "money" || type === "num"
          ? [`${word} ${written(value, type === "money")}`]
          : [];
      });
      if (step.move !== undefined && step.as !== undefined) {
        const into = c.kinds[kind]?.makes[String(step.by)]?.kind ?? kind;
        made.set(String(step.as), { kind: into, with: into === kind ? made.get(as)!.with : {} });
      }
      if (step.move !== undefined)
        facts.push(
          `${capital(nameOf(as))}: ${[moveWord(c.def, kind, String(step.by)), ...said].join(", ")}.`,
        );
      else if (step.reverse !== undefined) facts.push(`${capital(nameOf(as))}: reversed.`);
      else if (step.add !== undefined) {
        const title = nameOf(as);
        const what = `New ${oneOf(c.def, kind)}${title.startsWith("the ") ? "" : ` “${title}”`}`;
        facts.push(`${[what, ...said].join(", ")}.`);
      } else if (said.length) facts.push(`${capital(nameOf(as))}: ${said.join(", ")}.`);
    }
    for (const [name, value] of Object.entries(treeOf(step.expect))) {
      if (typeof value !== "number") continue;
      const [head = "", part] = name.split(".");
      const record = made.get(head);
      const type =
        part === undefined
          ? c.figures[`${def.space}__${head}`]?.node.ty
          : record && typeOf(c, record.kind, part);
      if (type?.t !== "money" && type?.t !== "num") continue;
      const label =
        part === undefined
          ? `“${figureWord(c, `${def.space}__${head}`)}”`
          : `“${fieldWord(c.def, record!.kind, part)}” on ${nameOf(head)}`;
      const told = numbersIn(example.say).has(Math.abs(value));
      out.push({
        ask: [
          // The story itself runs past this point, so it is told only when nothing has happened yet.
          ...(facts.length
            ? [
                "Say this happens:",
                ...(dated ? [`- Today is ${dayText(example.today.slice(0, 10))}.`] : []),
                ...facts.map((fact) => `- ${fact}`),
              ]
            : [capital(example.say.trim())]),
          `What should ${label} say then?`,
        ].join("\n"),
        value,
        money: type.t === "money",
        numbers: [...numbers],
        facts: facts.length,
        told,
        story,
      });
    }
  }
  return out;
}

/** What someone reading a card on a phone can hold in mind. */
const FEW_FACTS = 5;

/**
 * One example as a question that doesn't say what this Space answers, from the owner's own story: the first
 * written, unless only the check's or another Space's are left. An amount above zero and few facts come first.
 */
export function questionOf(def: Def, c: C, home: string): Question | undefined {
  const written = writtenIn(home);
  const rank = (one: Asking) => [
    one.facts > 0 ? 0 : 1,
    one.value === 0 ? 1 : 0,
    one.facts > FEW_FACTS ? 1 : 0,
    one.value < 0 ? 1 : 0,
    one.story,
    one.money ? 0 : 1,
    one.numbers.includes(one.value) ? 1 : 0,
    one.told ? 1 : 0,
    one.facts,
  ];
  const all = def.examples ?? [];
  const own = all.filter((one) => !isCheckers(one) && !isElsewhere(def, one));
  const askedOf = (some: ReadonlyArray<Story>) =>
    some.flatMap((example, story) => askings(def, c, example, written, story));
  const asked = askedOf(own);
  const [best] = (asked.length > 0 ? asked : askedOf(all)).toSorted((a, b) => {
    const mine = rank(a);
    const theirs = rank(b);
    const at = mine.findIndex((value, index) => value !== theirs[index]);
    return at === -1 ? 0 : mine[at]! - theirs[at]!;
  });
  if (best === undefined) return undefined;
  const { value, money } = best;
  // Numbers from the story first: the mistakes people make are adding or missing one of them.
  const story = best.numbers.toSorted((a, b) => Math.abs(a - value) - Math.abs(b - value));
  const near = [...new Set([...story, value * 2, 0, value + 1])].filter(
    (one) => one !== value && one >= 0,
  );
  return {
    ask: best.ask,
    answers: shuffled(
      [value, ...near.slice(0, 2)].map((one) => written(one, money)),
      best.ask,
    ),
    right: written(value, money),
  };
}
