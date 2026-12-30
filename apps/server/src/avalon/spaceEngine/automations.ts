// What a Space does by itself: when something happens, tell someone, or give an agent an instruction.
import { AvalonEngineTriggerPeriod } from "@t3tools/contracts/avalonEngineTriggers";
import { alsoIn, grantsIn, type CKind, type Def, type Node } from "./lang.ts";
import { offeredIn } from "./roles.ts";
import { near, Problem } from "./parse.ts";

const PERIODS = AvalonEngineTriggerPeriod.literals;
type Period = AvalonEngineTriggerPeriod;

export type AutomationDef = {
  when: {
    added?: string;
    given?: string;
    moved?: string;
    /** The stage it moves to, or the person field it is given to. */
    to?: string;
    late?: string;
    by?: number;
    due?: string;
    within?: number;
    wait?: string;
    figure?: string;
    above?: number;
    below?: number;
    in?: string;
  };
  /** `me` is whoever switched it on; else roles of this Space and people a record names. */
  tell?: string | string[];
  say?: string;
  /** What to ask the agent that looks after the company. */
  agent?: string;
  /** Kinds of connected app the agent can't do this without. */
  needs?: string[];
};
export type AutomationWhen =
  | { on: "added"; kind: string }
  /** Someone is newly in this field, whether it is added with them there or changes to them. */
  | { on: "given"; kind: string; field: string }
  | { on: "moved"; kind: string; to: string }
  /** Days past the date, or before it when negative. */
  | { on: "late"; kind: string; wait?: string; days?: number }
  /** `limit` is in whole units of the figure: 5000 is five thousand of the home currency. */
  | { on: "figure"; figure: string; side: "above" | "below"; limit: number; period?: Period };
export type Automation = {
  name: string;
  space: string;
  when: AutomationWhen;
  does: { tell: string[]; say?: string } | { agent: string; needs: string[] };
};

const MOST = 20;
const MOST_DAYS = 365;
const MOST_SAY = 400;
const MOST_ASK = 800;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;
const NEED = /^[a-z0-9][a-z0-9 ._-]{0,39}$/i;
/** The words each kind of `when` may have beside its own. */
const BESIDE = {
  added: [],
  given: ["to"],
  moved: ["to"],
  late: ["by", "wait"],
  due: ["within", "wait"],
  figure: ["above", "below", "in"],
} as const;
type On = keyof typeof BESIDE;
const ONS = Object.keys(BESIDE) as On[];

export type AutomationWorld = {
  kinds: Record<string, CKind>;
  figures: Record<string, { node: Node; dated: boolean }>;
  /** Every name of a kind a formula may read. */
  names: (kind: string) => string[];
  figureKey: (figure: string) => string;
  aggregates: (node: Node) => string[];
};

/** Reads one Space's automations. Each that can't work is a problem in words its author can act on. */
export function readAutomations(
  d: Def,
  within: string,
  world: AutomationWorld,
  guard: (read: () => void) => void,
): Automation[] {
  const out: Automation[] = [];
  const written = Object.entries(d.automations ?? {});
  const seen = new Map<string, string>();
  guard(() => {
    if (written.length > MOST)
      throw new Problem(
        `${within}automations`,
        `A Space may have ${MOST} automations, and this has ${written.length}. Join those that watch the same thing.`,
      );
  });
  for (const [name, x] of written)
    guard(() => {
      const at = `${within}automations.${name}`;
      if (!NAME.test(name) || name in Object.prototype)
        throw new Problem(at, `"${name}" can't be a name. Use small letters and _.`);
      const when = readWhen(d, x.when, `${at}.when`, world);
      const does = readDoes(d, x, when, at, world);
      const key = JSON.stringify([when, "tell" in does ? does.tell.toSorted() : "agent"]);
      const twin = seen.get(key);
      if (twin !== undefined)
        throw new Problem(at, `This does the same as "${twin}", so it would all come twice.`);
      seen.set(key, name);
      out.push({ name, space: d.space, when, does });
    });
  return out;
}

function readWhen(
  d: Def,
  x: AutomationDef["when"],
  at: string,
  { kinds, figures, figureKey }: AutomationWorld,
): AutomationWhen {
  const given = ONS.filter((on) => x[on] !== undefined);
  const [on] = given;
  if (on === undefined || given.length > 1)
    throw new Problem(at, `Say one thing to watch: ${ONS.join(", ")}.`, [
      "{ added: jobs }",
      "{ given: jobs, to: holder }",
      "{ moved: jobs, to: done }",
      "{ late: jobs, by: 3 }",
      "{ due: jobs, within: 7 }",
    ]);
  const beside: ReadonlyArray<string> = BESIDE[on];
  for (const word of Object.keys(x))
    if (word !== on && !beside.includes(word))
      throw new Problem(`${at}.${word}`, `\`${word}\` doesn't go with \`${on}\`.`, [...beside]);
  if (on === "figure") {
    const figure = x.figure!;
    const key = figureKey(figure);
    if (d.figures?.[figure] === undefined)
      throw new Problem(
        `${at}.figure`,
        `This Space has no figure "${figure}".`,
        near(figure, Object.keys(d.figures ?? {})),
      );
    const held = figures[key];
    if (held !== undefined && held.node.ty.t !== "num" && held.node.ty.t !== "money")
      throw new Problem(`${at}.figure`, `"${figure}" is not a number, so it can't pass a limit.`);
    if ((x.above === undefined) === (x.below === undefined))
      throw new Problem(at, "Say `above` or `below`, with a number.", ["above: 10", "below: 10"]);
    const period = PERIODS.find((one) => one === x.in);
    if (x.in !== undefined && period === undefined)
      throw new Problem(`${at}.in`, `There is no period "${x.in}".`, [...PERIODS]);
    if (period !== undefined && held?.dated === false)
      throw new Problem(
        `${at}.in`,
        `"${figure}" has a part with no date, so it can't be read for a period.`,
        [`add "on" to each part of figures.${figure}`],
      );
    return {
      on,
      figure,
      side: x.above === undefined ? "below" : "above",
      limit: (x.above ?? x.below)!,
      ...(period === undefined ? {} : { period }),
    };
  }
  const kind = x[on]!;
  const own = Object.keys(d.kinds ?? {});
  const ck = kinds[kind];
  if (!own.includes(kind) || ck === undefined)
    throw new Problem(
      `${at}.${on}`,
      `This Space has no kind "${kind}" of its own. An automation belongs in the Space that keeps what it watches.`,
      near(kind, own),
    );
  if (on === "given") {
    const people = Object.values(ck.fields).flatMap(({ name, ty }) =>
      ty.t === "person" || ty.t === "people" ? [name] : [],
    );
    if (x.to === undefined)
      throw new Problem(`${at}.to`, "Say which person field it is given `to`.", people);
    if (!people.includes(x.to))
      throw new Problem(
        `${at}.to`,
        ck.fields[x.to] === undefined
          ? `${kind} have no person field "${x.to}".`
          : `"${x.to}" on ${kind} is not a person.`,
        near(x.to, people),
      );
    return { on, kind, field: x.to };
  }
  if (on === "added" || on === "moved") {
    if (ck.part !== undefined)
      throw new Problem(
        `${at}.${on}`,
        `${kind} are part of ${ck.part.to} and many come at once, so this would send one message for each. Watch ${ck.part.to}.`,
        [ck.part.to],
      );
    if (on === "added") return { on, kind };
    if (x.to === undefined || !ck.stages.includes(x.to))
      throw new Problem(
        `${at}.to`,
        x.to === undefined ? "Say which stage it moves `to`." : `There is no stage "${x.to}".`,
        x.to === undefined ? ck.stages : near(x.to, ck.stages),
      );
    return { on, kind, to: x.to };
  }
  const dated = ck.waits.filter((wait) => wait.until !== undefined);
  if (ck.done === undefined || dated.length === 0)
    throw new Problem(
      `${at}.${on}`,
      `Nothing says when one of the ${kind} is due. Give the kind \`waits\` with \`by\`, and \`done\`.`,
    );
  if (x.wait !== undefined && !dated.some((wait) => wait.name === x.wait))
    throw new Problem(
      `${at}.wait`,
      `${kind} have no wait "${x.wait}" with a date.`,
      dated.map((wait) => wait.name),
    );
  const count = on === "late" ? x.by : x.within;
  if (on === "due" && count === undefined)
    throw new Problem(at, "Say how many days before: `within`.", ["within: 7"]);
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > MOST_DAYS))
    throw new Problem(
      `${at}.${on === "late" ? "by" : "within"}`,
      `This is a whole number of days, from 1 to ${MOST_DAYS}.`,
    );
  return {
    on: "late",
    kind,
    ...(x.wait === undefined ? {} : { wait: x.wait }),
    ...(count === undefined ? {} : { days: on === "late" ? count : -count }),
  };
}

function readDoes(
  d: Def,
  x: AutomationDef,
  when: AutomationWhen,
  at: string,
  world: AutomationWorld,
): Automation["does"] {
  if ((x.tell === undefined) === (x.agent === undefined))
    throw new Problem(at, "Say who to `tell`, or what to ask the `agent`: one of the two.", [
      "tell: me",
      "agent: Draft a reply and show it to me.",
    ]);
  const short = (word: "say" | "agent", most: number) => {
    const text = x[word]?.trim();
    if (text !== undefined && text.length > most)
      throw new Problem(`${at}.${word}`, `This is too long. Say it in ${most} letters or fewer.`);
    return text;
  };
  if (x.agent !== undefined) {
    if (x.say !== undefined)
      throw new Problem(`${at}.say`, "`say` goes with `tell`. Put it in what you ask the agent.");
    for (const need of x.needs ?? [])
      if (!NEED.test(need))
        throw new Problem(
          `${at}.needs`,
          `"${need}" can't be the name of an app. Say mail, calendar, or what the connection is called.`,
          ["mail", "calendar"],
        );
    return {
      agent: short("agent", MOST_ASK)!,
      needs: [...new Set((x.needs ?? []).map((need) => need.toLowerCase()))],
    };
  }
  if (x.needs !== undefined)
    throw new Problem(`${at}.needs`, "Telling people needs no other app. Leave `needs` out.");
  const tell = [...new Set([x.tell!].flat())];
  if (tell.length === 0) throw new Problem(`${at}.tell`, "Say who to tell.", ["me"]);
  for (const who of tell) readWho(d, who, when, `${at}.tell`, world);
  const say = short("say", MOST_SAY);
  if (when.on === "late" && (when.days === undefined || when.days === 1)) {
    const waits = world.kinds[when.kind]!.waits.filter(
      (wait) => wait.until !== undefined && (when.wait === undefined || wait.name === when.wait),
    );
    if (tell.length === 1 && say === undefined && waits.every((wait) => wait.on === tell[0]))
      throw new Problem(
        `${at}.tell`,
        "The app already reminds whoever it waits on when it is late. Leave this out, or tell someone else.",
      );
  }
  return { tell, ...(say ? { say } : {}) };
}

function readWho(
  d: Def,
  who: string,
  when: AutomationWhen,
  at: string,
  { kinds, figures, names, figureKey, aggregates }: AutomationWorld,
) {
  if (who === "me") return;
  // What it brings counts too, and only a role people are given can be told anything.
  const role = d.roles?.[who] && [who, ...alsoIn(d, who)].map((one) => new Map(grantsIn(d, one)));
  const roles = offeredIn(d);
  if (when.on === "figure") {
    if (role === undefined)
      throw new Problem(at, `Nobody here is called "${who}".`, near(who, ["me", ...roles]));
    const node = figures[figureKey(when.figure)]?.node;
    for (const kind of node === undefined ? [] : aggregates(node))
      if (!role.some((grants) => [grants.get(kind) ?? []].flat().some(({ see }) => see === "all")))
        throw new Problem(
          at,
          `${who} can't open all the ${kind} "${when.figure}" adds up, so they can't be told what it comes to.`,
          ["me"],
        );
    return;
  }
  const ck = kinds[when.kind]!;
  const type = (ck.fields[who]?.ty ?? ck.values[who]?.node.ty ?? ck.facts[who]?.ty)?.t;
  const named = type === "person" || type === "people";
  if (role !== undefined && named)
    throw new Problem(at, `"${who}" is a role here and also on ${when.kind}. Rename one.`);
  if (role === undefined && !named) {
    const all = names(when.kind);
    throw new Problem(
      at,
      all.includes(who)
        ? `"${who}" on ${when.kind} is not a person.`
        : `Nobody here is called "${who}".`,
      near(who, [
        "me",
        ...roles,
        ...all.filter((name) => {
          const ty = ck.fields[name]?.ty ?? ck.values[name]?.node.ty ?? ck.facts[name]?.ty;
          return ty?.t === "person" || ty?.t === "people";
        }),
      ]),
    );
  }
  let opened = ck;
  while (opened.part !== undefined) opened = kinds[opened.part.to]!;
  if (role !== undefined && !role.some((grants) => grants.has(opened.name)))
    throw new Problem(
      at,
      `${who} can't open ${when.kind}, so they would never be told. Let them see it under roles, or tell someone else.`,
      ["me"],
    );
}
