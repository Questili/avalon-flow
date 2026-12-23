import { doorLabel } from "../outside/says.ts";
import type { KinEngineCan, KinEngineNeed } from "@t3tools/contracts";

import type { Automation } from "../automations.ts";
import type { C } from "../lang.ts";
import { knownBy } from "../roles.ts";
import { readable } from "../service/words.ts";
import { automationSays } from "../triggers/say.ts";
import { listed, manyOf, oneOf, roleWord } from "./words.ts";

/** Names a line can hold before it counts the rest. */
const NAMED = 8;
const some = (names: ReadonlyArray<string>) =>
  names.length <= NAMED
    ? listed(names)
    : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;

/** Everything these Spaces' automations need connected, once each. */
export const needsOf = (automations: ReadonlyArray<Automation>) => [
  ...new Set(automations.flatMap(({ does }) => ("agent" in does ? does.needs : []))),
];

/** An automation as its owner reads it before the tap: what an agent is asked is said word for word. */
export const automationLine = (
  c: C,
  automation: Automation,
  home: string,
  agent: string | undefined,
) => {
  const { does } = automation;
  const says = automationSays(c, automation, home, {
    me: "you",
    agent: agent ?? "your agent",
    about: true,
  });
  const words = "agent" in does ? does.agent : does.say;
  return words === undefined ? `${says}.` : `${says}: “${words}”`;
};

/** What these Spaces can do once live: who sees them, what they do by themselves, what they connect to. */
export function canOf(input: {
  readonly c: C;
  readonly spaces: ReadonlyArray<string>;
  /** Who holds a role here now. Owners see everything and aren't among them. */
  readonly people: ReadonlyArray<{ readonly name: string; readonly role: string }>;
  readonly home: string;
  readonly needs: ReadonlyArray<KinEngineNeed>;
  readonly agent: string | undefined;
}): KinEngineCan {
  const { c, people } = input;
  const mine = new Set(input.spaces);
  const kinds = Object.values(c.kinds).filter((kind) => mine.has(kind.space));
  const automations = c.automations.filter((one) => mine.has(one.space));
  const roles = Object.values(c.roles).some((grants) =>
    Object.keys(grants).some((kind) => mine.has(c.kinds[kind]?.space ?? "")),
  );
  const byRole = [...Map.groupBy(people, (one) => one.role)].map(
    ([role, them]) => `${some(them.map((one) => one.name))} (${roleWord(role)})`,
  );
  const dated = kinds.filter(
    (kind) => kind.done !== undefined && kind.waits.some((wait) => wait.until !== undefined),
  );
  const byRoleAsked = Map.groupBy(
    kinds.flatMap(({ name, done, waits }) =>
      done === undefined
        ? []
        : [
            ...new Set(
              waits.flatMap((wait) => (wait.who === undefined ? knownBy(c.def, wait.on) : [])),
            ),
          ].map((role) => ({ role, many: manyOf(c.def, name) })),
    ),
    (one) => one.role,
  );
  const doors = Object.values(c.doors).filter((door) => mine.has(door.space));
  const outside = doors.length
    ? ` People outside, only by a link: ${listed(doors.map((door) => doorLabel(c, door)))}.`
    : "";
  const again = kinds.filter((kind) => kind.repeat?.every !== undefined);
  return {
    sees: `${
      byRole.length
        ? `Owners, ${listed(byRole)}.`
        : roles
          ? "Only owners, until you give someone a role."
          : "Only owners."
    }${outside}`,
    itself: [
      ...(dated.length
        ? [
            `Reminds whoever ${listed(dated.map((kind) => manyOf(c.def, kind.name)))} wait on: the day before, on the day and once late.`,
          ]
        : []),
      ...[...byRoleAsked].map(
        ([role, asked]) =>
          `Asks everyone with the role ${readable(role)} about ${listed(asked.map((one) => one.many))} until one of them answers, or the owners when none of them can.`,
      ),
      ...again.map(
        (kind) => `Adds the next ${oneOf(c.def, kind.name)} when one that repeats is done.`,
      ),
      ...automations.map((one) => automationLine(c, one, input.home, input.agent)),
      ...(automations.some(({ does }) => "agent" in does)
        ? ["Anything an agent would change or send waits for your tap."]
        : []),
    ],
    connects: [...input.needs],
  };
}

/** The same in a chat, where a card is only words. */
export const canText = ({ sees, itself, connects }: KinEngineCan) =>
  [
    `Who sees it: ${sees}`,
    ...(itself.length === 0
      ? ["By itself: nothing."]
      : ["By itself, as you:", ...itself.map((line) => `- ${line}`)]),
    connects.length === 0
      ? "Connects to nothing outside the app."
      : `Needs ${listed(
          connects.map((one) =>
            one.ready ? `${one.label} (connected)` : `${one.label} (not connected yet)`,
          ),
        )}.${connects.every((one) => one.ready) ? "" : " Open the draft to connect. What needs it waits until then."}`,
  ].join("\n");
