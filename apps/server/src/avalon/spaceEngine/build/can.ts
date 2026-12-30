import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";

import type { Automation } from "../automations.ts";
import { OWNERS, type C, type CKind, type Def } from "../lang.ts";
import { knownBy, offeredIn } from "../roles.ts";
import { goesByDay } from "../rounds.ts";
import { readable } from "../service/words.ts";
import { automationSays } from "../triggers/say.ts";
import { either, listed, manyOf, oneOf, roleWord } from "./words.ts";

/** Names a line can hold before it counts the rest. */
const NAMED = 8;
export const named = (names: ReadonlyArray<string>) =>
  names.length <= NAMED
    ? listed(names)
    : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;

/** Everything these Spaces' automations need connected, once each. */
export const needsOf = (automations: ReadonlyArray<Automation>) => [
  ...new Set(automations.flatMap(({ does }) => ("agent" in does ? does.needs : []))),
];

/** An automation as its owner reads it before the tap: what an agent is asked is in its own words. */
const automationLine = (
  c: C,
  automation: Automation,
  home: string,
  agent: string | undefined,
  most = Infinity,
) => {
  const { does } = automation;
  const says = automationSays(c, automation, home, {
    me: "you",
    agent: agent ?? "your agent",
    about: true,
  });
  const words = "agent" in does ? does.agent : does.say;
  if (words === undefined) return `${says}.`;
  const split = words.split(/\s+/);
  return `${says}: “${split.length > most ? `${split.slice(0, most).join(" ")}…` : words}”`;
};

/** Who can open Spaces that go live now, in one sentence. */
export const whoOpens = (
  c: C,
  defs: ReadonlyArray<Def>,
  /** Who holds a role there already. Owners open everything and aren't among them. */
  people: ReadonlyArray<{
    readonly person: string | null;
    readonly name: string;
    readonly role: string;
  }>,
  /** Whether nothing else is being published, so the card's own title says which. */
  alone: boolean,
) => {
  const them = defs.length === 1 ? "it" : "them";
  const what = alone ? them : listed(defs.map((def) => def.name));
  const all = [...new Set(people.flatMap((one) => (one.person === null ? [one.role] : [])))];
  const roles = (some: ReadonlyArray<string>) => listed(some.map(roleWord));
  const theirs = [
    ...Map.groupBy(
      people.filter((one) => one.person !== null && !all.includes(one.role)),
      (one) => one.person,
    ).values(),
  ].map((some) => ({
    name: some[0]!.name,
    has: roles([...new Set(some.map((one) => one.role))].toSorted()),
  }));
  const who = [
    ...(all.length ? [`everyone (${roles(all)})`] : []),
    ...[...Map.groupBy(theirs, (one) => one.has)].map(
      ([has, some]) => `${named(some.map((one) => one.name))} (${all.length ? "also " : ""}${has})`,
    ),
  ];
  if (who.length) return `${listed(["Owners", ...who])} can open ${what}.`;
  return defs.some((def) => offeredIn(def, c).length)
    ? `Only owners can open ${what} until you share ${them}.`
    : `Only owners can open ${what}.`;
};

export const REVIEW_REST = "Look at it first for the rest.";
const WAITS = "An agent changes or sends nothing without your tap.";
const isRepeated = (kind: CKind | undefined) => kind?.repeat?.every !== undefined;
const addsNext = (c: C, kind: CKind) =>
  goesByDay(kind)
    ? `Adds each repeating ${oneOf(c.def, kind.name)} on its day.`
    : `Adds the next ${oneOf(c.def, kind.name)} once a repeating one is done.`;
const isDated = (kind: CKind | undefined) =>
  kind?.done !== undefined && kind.waits.some((wait) => wait.until !== undefined);
/** The roles whose holders are asked about a kind until one of them answers. */
const askedOf = (c: C, kind: CKind | undefined) =>
  kind?.done === undefined
    ? []
    : [
        ...new Set(
          kind.waits.flatMap((wait) => (wait.who === undefined ? knownBy(c.def, wait.on) : [])),
        ),
      ];

/**
 * What these Spaces do by themselves once live, in words; with `was`, only what they didn't do
 * before, and what they stop doing.
 */
export function itselfSays(input: {
  readonly c: C;
  readonly spaces: ReadonlyArray<string>;
  readonly home: string;
  readonly agent?: string | undefined;
  readonly was?: {
    readonly c: C;
    readonly holds: (role: string, space: string) => boolean;
  };
  /** How many words of what an agent is asked to say. */
  readonly most?: number | undefined;
}): ReadonlyArray<string> {
  const { c, was, home, agent, most } = input;
  const mine = new Set(input.spaces);
  const kinds = Object.values(c.kinds).filter((kind) => mine.has(kind.space));
  const dated = kinds.filter((kind) => isDated(kind) && !isDated(was?.c.kinds[kind.name]));
  const asked = Map.groupBy(
    kinds.flatMap((kind) => {
      const had = was && askedOf(was.c, was.c.kinds[kind.name]);
      return askedOf(c, kind)
        .filter(
          (role) =>
            !had?.includes(role) && (role === OWNERS || was?.holds(role, kind.space) !== false),
        )
        .map((role) => ({ role, many: manyOf(c.def, kind.name) }));
    }),
    (one) => one.role,
  );
  const again = kinds.filter((kind) => isRepeated(kind) && !isRepeated(was?.c.kinds[kind.name]));
  const theirs = (from: C) => from.automations.filter((one) => mine.has(one.space));
  const same = (a: Automation, b: Automation) => a.space === b.space && a.name === b.name;
  const does = ({ when, does }: Automation) => JSON.stringify([when, does]);
  const had = was === undefined ? [] : theirs(was.c);
  const automations = theirs(c).filter(
    (one) => !had.some((old) => same(old, one) && does(old) === does(one)),
  );
  const gone = had.filter((old) => !theirs(c).some((one) => same(old, one)));
  return [
    ...(dated.length
      ? [
          `Reminds people of their ${listed(dated.map((kind) => manyOf(c.def, kind.name)))} the day before, that day and once late.`,
        ]
      : []),
    ...[...asked].map(([role, some]) =>
      role === OWNERS && !(OWNERS in c.roles)
        ? `Asks the owners about ${listed(some.map((one) => one.many))} until one answers.`
        : `Asks everyone with the role ${readable(role)} about ${listed(some.map((one) => one.many))} until one answers. If none can, asks the owners.`,
    ),
    ...again.map((kind) => addsNext(c, kind)),
    ...automations.map((one) => {
      const line = automationLine(c, one, home, agent, most);
      return had.some((old) => same(old, one))
        ? `Now ${line.charAt(0).toLowerCase()}${line.slice(1)}`
        : line;
    }),
    ...(was === undefined
      ? []
      : gone.map((one) => `Stops: ${automationLine(was.c, one, home, agent, most)}`)),
    ...(was === undefined && automations.some(({ does }) => "agent" in does) ? [WAITS] : []),
  ];
}

const AGENT_WORDS = 12;
/**
 * The same for a chat's card: what only tells their own people something is one line together. What
 * an agent is asked or what changes records is still named one by one. The draft's page has it all.
 */
export function itselfBriefly(input: {
  readonly c: C;
  readonly spaces: ReadonlyArray<string>;
  readonly home: string;
  readonly agent?: string | undefined;
}): ReadonlyArray<string> {
  const { c, home, agent } = input;
  const mine = new Set(input.spaces);
  const kinds = Object.values(c.kinds).filter((kind) => mine.has(kind.space));
  const automations = c.automations.filter((one) => mine.has(one.space));
  const tells = automations.flatMap(({ when, does }) => ("agent" in does ? [] : [when.on]));
  const states = [
    ...(kinds.some(isDated) || tells.includes("late") ? ["due", "late"] : []),
    ...(kinds.some((kind) => askedOf(c, kind).length) ? ["unanswered"] : []),
    ...(tells.some((on) => on !== "late" && on !== "figure") ? ["new"] : []),
  ];
  const topics = [
    ...(states.length ? [`what is ${either(states)}`] : []),
    ...(tells.includes("figure") ? ["totals to watch"] : []),
  ];
  return [
    ...(topics.length ? [`Reminds people about ${listed(topics)}.`] : []),
    ...kinds.filter(isRepeated).map((kind) => addsNext(c, kind)),
    ...automations.flatMap((one) =>
      "agent" in one.does ? [automationLine(c, one, home, agent, AGENT_WORDS)] : [],
    ),
  ];
}

/** A publish card in a chat, where it is only words. */
export const cardText = (
  brief: ReadonlyArray<string>,
  itself: ReadonlyArray<string>,
  { connects, itself: all }: Pick<AvalonEnginePublishCard, "itself" | "connects">,
) => {
  const missing = connects.map((one) => one.label);
  const [first = ""] = itself;
  const cut =
    all.filter((line) => line !== WAITS).length > itself.length ||
    itself.some((line) => !all.includes(line));
  return [
    ...brief,
    ...(itself.length > 1
      ? ["In your name, it:", ...itself.map((line) => `- ${line}`)]
      : itself.map(() => `In your name, it ${first.charAt(0).toLowerCase()}${first.slice(1)}`)),
    ...(all.includes(WAITS) ? [WAITS] : []),
    ...(cut && !brief.includes(REVIEW_REST) ? [REVIEW_REST] : []),
    ...(missing.length ? [`Needs ${listed(missing)}, not connected yet.`] : []),
  ].join("\n");
};
