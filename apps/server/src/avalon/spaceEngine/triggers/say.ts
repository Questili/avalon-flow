import {
  avalonCurrency,
  type AvalonEngineTriggerAction,
  type AvalonEngineTriggerWhen,
} from "@t3tools/contracts";

import type { Automation } from "../automations.ts";
import type { C } from "../lang.ts";
import { figureLabel, labelOf, readable } from "../service/words.ts";
import { figureKeyOf, formatFigureValue, kindOneWord, stageWord } from "./evaluate.ts";
import { isLateAgent } from "./lateAgent.ts";

const listed = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
const an = (word: string) =>
  /^[aeiou]/i.test(word) && !/^(uni|use|usa|eu|one)/i.test(word) ? `an ${word}` : `a ${word}`;
const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`);

const PERIOD = {
  today: "today",
  this_month: "this month",
  last_month: "last month",
  this_year: "this year",
} as const;

/** Which date it goes by, when a kind has more than one and "due" alone wouldn't say. */
export const dateLabel = (c: C, kindName: string, waitName: string | undefined) => {
  const dated = c.kinds[kindName]?.waits.filter((wait) => wait.until !== undefined) ?? [];
  const wait = dated.find((one) => one.name === waitName);
  if (dated.length < 2 || wait?.by === undefined) return undefined;
  const field = c.kinds[kindName]!.fields[wait.by];
  return /^\w+$/.test(wait.by) ? labelOf(wait.by, field?.d) : readable(wait.name);
};

/** "when an order is 10 days late" */
export const whenSays = (c: C, space: string, when: AvalonEngineTriggerWhen, home: string) => {
  if (when._tag === "figure") {
    const key = figureKeyOf(space, when.figure);
    const limit = formatFigureValue(c, key, when.threshold, when.currency, home);
    const period = when.period === undefined ? "" : ` ${PERIOD[when.period]}`;
    return `when ${figureLabel(c, key)}${period} ${when.side === "above" ? "goes above" : "drops below"} ${limit}`;
  }
  const one = an(kindOneWord(c, when.kind).toLowerCase());
  if (when._tag === "added") return `when ${one} is added`;
  if (when._tag === "given")
    return `when someone new is put under “${labelOf(when.field, c.kinds[when.kind]?.fields[when.field]?.d)}” on ${one}`;
  if (when._tag === "stage") return `when ${one} reaches ${stageWord(c, when.kind, when.stage)}`;
  const date = dateLabel(c, when.kind, when.wait);
  const of = date === undefined ? undefined : `“${date}” on ${one}`;
  const { days = 1 } = when;
  if (days > 1)
    return of === undefined
      ? `when ${one} is ${daysText(days)} late`
      : `when ${of} is ${daysText(days)} past`;
  if (days === 1) return of === undefined ? `when ${one} is late` : `when ${of} is past`;
  if (days === 0) return of === undefined ? `on the day ${one} is due` : `on the day in ${of}`;
  return `${daysText(-days)} before ${of ?? `${one} is due`}`;
};

/** Whom a definition tells, with `me` as whoever reads or runs it. */
export const whoSays = (
  c: C,
  space: string,
  when: Automation["when"],
  tell: ReadonlyArray<string>,
  me: string,
) =>
  listed(
    tell.map((who) => {
      if (who === "me") return me;
      const held = when.on === "figure" ? undefined : c.kinds[when.kind];
      const field = held?.fields[who];
      const isPerson =
        field !== undefined || held?.values[who] !== undefined || held?.facts[who] !== undefined;
      return isPerson
        ? `whoever is under “${labelOf(who, field?.d)}”`
        : `everyone with the role ${readable(who)}`;
    }),
  );

/** What to watch, as triggers keep it: limits on money in its smallest unit. */
export const wireWhen = (
  c: C,
  { space, when }: Automation,
  home: string,
): AvalonEngineTriggerWhen => {
  switch (when.on) {
    case "added":
      return { _tag: "added", kind: when.kind };
    case "given":
      return { _tag: "given", kind: when.kind, field: when.field };
    case "moved":
      return { _tag: "stage", kind: when.kind, stage: when.to };
    case "late":
      return {
        _tag: "late",
        kind: when.kind,
        ...(when.wait === undefined ? {} : { wait: when.wait }),
        ...(when.days === undefined ? {} : { days: when.days }),
      };
    case "figure": {
      const money = c.figures[figureKeyOf(space, when.figure)]?.node.ty.t === "money";
      return {
        _tag: "figure",
        figure: when.figure,
        side: when.side,
        threshold: money
          ? Math.round(when.limit * 10 ** avalonCurrency(home).decimals)
          : when.limit,
        ...(money ? { currency: home } : {}),
        ...(when.period === undefined ? {} : { period: when.period }),
      };
    }
  }
};
export const wireAction = ({ does }: Automation): AvalonEngineTriggerAction =>
  "agent" in does
    ? { _tag: "agent_turn", say: does.agent }
    : { _tag: "tell_them", who: does.tell, ...(does.say === undefined ? {} : { say: does.say }) };

/** One automation as a sentence: "Tell Rhea when an order is late", or "Tells you …" about a Space. */
export const automationSays = (
  c: C,
  automation: Automation,
  home: string,
  {
    me,
    agent,
    about = false,
  }: { readonly me: string; readonly agent: string; readonly about?: boolean },
) => {
  const { space, when, does } = automation;
  const s = about ? "s" : "";
  if (isLateAgent({ part: automation.name }))
    return `Ask${s} the agent that has it ${whenSays(c, space, wireWhen(c, automation, home), home)}`;
  if (when.on === "given" && "tell" in does && does.tell.every((who) => who === when.field)) {
    const { fields } = c.kinds[when.kind]!;
    const one = an(kindOneWord(c, when.kind).toLowerCase());
    return `Tell${s} whoever is put under “${labelOf(when.field, fields[when.field]?.d)}” on ${one}`;
  }
  const act =
    "agent" in does ? `Ask${s} ${agent}` : `Tell${s} ${whoSays(c, space, when, does.tell, me)}`;
  return `${act} ${whenSays(c, space, wireWhen(c, automation, home), home)}`;
};
