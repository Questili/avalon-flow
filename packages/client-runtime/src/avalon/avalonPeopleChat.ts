import {
  avalonIsPeopleChat,
  type AvalonAgentId,
  type AvalonChatSummary,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import { msg } from "gt-i18n";

import { avalonConnectionHelp, avalonFailureText } from "./avalonAnswers.ts";
import { AVALON_AGENT_CHAT_PRIVACY, AVALON_PERSON_GONE_LINE } from "./avalonLeadPresentation.ts";
import { avalonSearchText } from "./avalonSearchText.ts";

/**
 * A chat between two people. Anyone starts one with anyone on the team, and starting it again
 * opens the same one. The host lets only those two read it: not the owner, not a co-owner.
 */
export const AVALON_PEOPLE_CHAT = {
  message: "Message",
  newChat: "Message someone",
  pickTitle: "Message someone",
  pickDetail: "A chat between the two of you. Only you and they can read it.",
  people: "People",
  agents: "Agents",
  noOne: "Nobody else is on the team yet.",
  noOneDetail: "An owner adds teammates from Settings.",
  noAgents: msg("No agents to message yet."),
  noAgentsDetail: msg("An owner adds agents from Settings."),
  searchPeople: msg("Search people"),
  searchAgents: msg("Search agents"),
  noMatch: msg("No matches found"),
  tryDifferentName: msg("Try a different name."),
  showMore: (remaining: number) => msg`Show more (${{ remaining }})`,
  get loadFailed() {
    return avalonConnectionHelp();
  },
  /** At the chat's top, beside the other person's name: the host's rule, not a promise of ours. */
  privacy: "Only you two can read this.",
};

/** The line under a pair chat's name: when the other person is away, that first. */
export const avalonPairLine = (away: string | null) =>
  away === null ? AVALON_PEOPLE_CHAT.privacy : `${away}. ${AVALON_PEOPLE_CHAT.privacy}`;

export const AVALON_PEOPLE_PICKER_PAGE_SIZE = 25;

export type AvalonPeoplePickerTab = "people" | "agents";

/** Picks People when teammates exist, else Agents when only agents exist. */
export function avalonDefaultPeoplePickerTab(
  peopleCount: number,
  agentsCount: number,
): AvalonPeoplePickerTab {
  return peopleCount === 0 && agentsCount > 0 ? "agents" : "people";
}

/** Filters teammates by display name or optional handle. */
export function avalonFilterPeople<
  P extends { readonly displayName: string; readonly handle?: string | null | undefined },
>(people: ReadonlyArray<P>, query: string): ReadonlyArray<P> {
  const words = avalonSearchText(query);
  if (words === "") return people;
  return people.filter(
    (person) =>
      avalonSearchText(person.displayName).includes(words) ||
      (person.handle != null && avalonSearchText(person.handle).includes(words)),
  );
}

/** Filters agents by name or intro text. */
export function avalonFilterAgents<A extends Pick<AvalonNewChatAgent, "name" | "intro">>(
  agents: ReadonlyArray<A>,
  query: string,
): ReadonlyArray<A> {
  const words = avalonSearchText(query);
  if (words === "") return agents;
  return agents.filter(
    (agent) =>
      avalonSearchText(agent.name).includes(words) ||
      (agent.intro !== null && avalonSearchText(agent.intro).includes(words)),
  );
}

/** Why a teammate's chat didn't open, in Avalon's words for each kind of failure. */
export const avalonPeopleChatProblem = (error: unknown) =>
  avalonFailureText(error, "Couldn't open that chat.", {
    refused: "You can't message this person.",
    gone: AVALON_PERSON_GONE_LINE,
  });

/** The other person in a chat between two people; null for any other chat. */
export function avalonPeopleChatWith(
  chat: Pick<AvalonChatSummary, "kind" | "teamId" | "members">,
  me: ReadonlySet<string>,
): AvalonPersonId | null {
  if (!avalonIsPeopleChat(chat)) return null;
  for (const member of chat.members)
    if (member.principal._tag === "person" && !me.has(member.principal.personId))
      return member.principal.personId;
  return null;
}

/** Whether this is a direct chat with that agent, still in it. */
export const avalonIsDirectChatWith = (
  chat: Pick<AvalonChatSummary, "kind" | "members">,
  agentId: AvalonAgentId,
): boolean =>
  chat.kind === "direct" &&
  chat.members.some(
    (member) =>
      member.leftAt === null &&
      member.principal._tag === "agent" &&
      member.principal.agentId === agentId,
  );

/** Why an agent's chat didn't open, in Avalon's words for each kind of failure. */
export const avalonAgentChatProblem = (error: unknown) =>
  avalonFailureText(error, "Couldn't open that chat.", {
    refused: "You can't message this agent.",
    gone: "That agent is no longer here.",
  });

/** Who the viewer can start a chat with: everyone else still on the team, by name. */
export function avalonMessageablePeople<
  P extends {
    readonly personId: AvalonPersonId;
    readonly displayName: string;
    readonly removed?: true | undefined;
  },
>(people: ReadonlyArray<P>, me: AvalonPersonId | null): ReadonlyArray<P> {
  return people
    .filter((person) => person.personId !== me && person.removed !== true)
    .sort((one, other) => one.displayName.localeCompare(other.displayName));
}

/** An agent in the new-chat list: its name, and what teammates see about it when its owner wrote it. */
export interface AvalonNewChatAgent {
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly intro: string | null;
}

type AvalonNewChatLeads = {
  readonly leads: ReadonlyArray<
    Pick<AvalonLeadsListResult["leads"][number], "agentId" | "name"> & {
      readonly retired?: unknown;
    }
  >;
  readonly contacts?:
    | ReadonlyArray<
        Pick<
          NonNullable<AvalonLeadsListResult["contacts"]>[number],
          "agentId" | "name" | "intro" | "ownerName"
        >
      >
    | undefined;
  readonly messageable?: AvalonLeadsListResult["messageable"];
};

/**
 * The agents a new chat lists: every one the host says the viewer may message, or on an older host
 * their own live agents and the agents they already have a chat with.
 */
function avalonListedAgents(leads: AvalonNewChatLeads | null) {
  if (leads === null) return [];
  const own = new Set(leads.leads.map((lead) => lead.agentId));
  return (
    leads.messageable ?? [
      ...leads.leads
        .filter((lead) => lead.retired === undefined)
        .map((lead) => ({ ...lead, intro: "", ownerName: undefined })),
      ...(leads.contacts ?? []).filter((contact) => !own.has(contact.agentId)),
    ]
  );
}

/** Every agent the viewer may message, in the new-chat list's order and rows. */
export function avalonMessageableAgents(
  leads: AvalonNewChatLeads | null,
): ReadonlyArray<AvalonNewChatAgent> {
  return avalonListedAgents(leads).map(avalonNewChatAgent);
}

const avalonNewChatAgent = (agent: {
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly intro: string;
}): AvalonNewChatAgent => ({
  agentId: agent.agentId,
  name: agent.name,
  intro: agent.intro.trim() === "" ? null : agent.intro.trim(),
});

/**
 * Everyone the viewer can start a chat with: people first, then every agent they may message.
 * Each kind is headed only when both show. `agentsNote` says who can read a chat with an agent
 * that isn't the viewer's own.
 */
export function avalonNewChatList<
  P extends {
    readonly personId: AvalonPersonId;
    readonly displayName: string;
    readonly removed?: true | undefined;
  },
>(people: ReadonlyArray<P>, me: AvalonPersonId | null, leads: AvalonNewChatLeads | null) {
  const persons = avalonMessageablePeople(people, me);
  const own = new Set((leads?.leads ?? []).map((lead) => lead.agentId));
  const listed = avalonListedAgents(leads);
  const agents = listed.map(avalonNewChatAgent);
  const headed = persons.length > 0 && agents.length > 0;
  return {
    people: persons,
    agents,
    peopleTitle: headed ? AVALON_PEOPLE_CHAT.people : null,
    agentsTitle: headed ? AVALON_PEOPLE_CHAT.agents : null,
    agentsNote: listed.some((agent) => !own.has(agent.agentId)) ? AVALON_AGENT_CHAT_PRIVACY : null,
  };
}
