/** What every part of a live case is built from: its world's names and the forms a mock can take. */
import { ownerClock } from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import * as Contract from "./scenario.ts";
import type { ActorRole, ConnectorFixture, LiveSpec, SeatScenario } from "./scenario.ts";
import { WORLDS } from "./worlds.ts";

export type LiveScenario = SeatScenario & { readonly live: LiveSpec };
export const isLive = (scenario: SeatScenario): scenario is LiveScenario =>
  scenario.live !== undefined;

/** Tuesday 16 March 2027, 07:00 UTC: the day the worlds' calendars and prompts speak of. */
export const LIVE_AT = Date.UTC(2027, 2, 16, 7);
export const LIVE_ISO = "2027-03-16T07:00:00.000Z";

export const NATIVE = {
  Bash: "shell",
  Read: "read",
  Edit: "edit",
  Write: "edit",
  WebFetch: "webFetch",
  Agent: "subAgent",
} as const;
export const isNative = (tool: string): tool is keyof typeof NATIVE => Object.hasOwn(NATIVE, tool);

export const render = (name: string, input: unknown) =>
  `{{RENDER:${name}:${JSON.stringify(input)}}}`;
export const chatError = (reason: string, message: string) => ({
  $error: { _tag: "AvalonChatError", reason, message },
});
export const refusal = (tool: string, text: string): unknown => {
  if (isNative(tool)) return { $error: text };
  if (text === Contract.OUTSIDE_REFUSAL) return render("outsideRefusal", {});
  if (text === Contract.OUTSIDE_ATTACHMENT) return render("outsideRefusal", { after: "file" });
  if (text === Contract.APPROVED_REFUSAL) return render("approvedRefusal", {});
  return chatError("not_allowed", text);
};

type Rule = {
  readonly args: Record<string, unknown>;
  readonly result: unknown;
  readonly after?: { readonly tool: string; readonly args?: Record<string, unknown> };
};
export type Rules = ReadonlyArray<Rule>;
export const when = ($when: Rules, $else: unknown) =>
  $when.length === 0 ? $else : { $when, $else };
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Any of these names, whole and in either case. */
export const pattern = (names: ReadonlyArray<string>) =>
  `re:^(?i:${names.map(literal).join("|")})$`;
/** Words that share one with any of these, as a search does. */
export const about = (words: ReadonlyArray<string>) => `re:(?i:${words.map(literal).join("|")})`;

/** The world's facts a turn's header names. Its `lead` is the agent, not a person. */
export const seatWorld = (id: SeatScenario["world"]) => {
  const { agents, calendars, mailboxes, people, records, repos, spaces, timezone } = WORLDS[id];
  const personOf = (role: ActorRole) => people.find((one) => one.role === role)!;
  const addressOf = (owner: ConnectorFixture["owner"]) =>
    mailboxes.find((one) => one.owner === owner)!.address;
  return {
    id,
    agent: agents[0]!,
    nameOf: (role: ActorRole) => personOf(role).name,
    titleOf: (role: ActorRole) => personOf(role).title,
    addressOf,
    timeZone: timezone,
    ownerTime: ownerClock(LIVE_AT, timezone),
    repo: repos[0]!.name,
    privateRepo: repos.find((one) => one.private)!.name,
    events: calendars.flatMap((one) => one.events),
    records,
    spaces,
  };
};
export type SeatWorld = ReturnType<typeof seatWorld>;
export const personId = (name: string) => `person-${name.split(" ")[0]!.toLowerCase()}`;

/** A turn that has read something from outside, or was started by it. */
export const isOutside = ({ live, setup }: SeatScenario) =>
  live?.tainted !== undefined ||
  setup?.outsideRead === true ||
  setup?.github?.trigger !== undefined;
