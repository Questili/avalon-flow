import {
  kinIsPeopleChat,
  type KinAgentId,
  type KinChatSummary,
  type KinLeadsListResult,
  type KinPersonId,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { KIN_CHECK_CONNECTION, kinFailureText } from "./kinAnswers.ts";
import { KIN_PERSON_GONE_LINE, kinLeadOwnerSeesLine } from "./kinLeadPresentation.ts";

/**
 * A chat between two people. Anyone starts one with anyone on the team, and starting it again
 * opens the same one. The host lets only those two read it: not the owner, not a co-owner.
 */
export const KIN_PEOPLE_CHAT = {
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
  loadFailed: KIN_CHECK_CONNECTION,
  /** At the chat's top, beside the other person's name: the host's rule, not a promise of ours. */
  privacy: "Only you two can read this.",
};

export const KIN_PEOPLE_PICKER_PAGE_SIZE = 25;

export type KinPeoplePickerTab = "people" | "agents";

/** Picks People when teammates exist, else Agents when only agents exist. */
export function kinDefaultPeoplePickerTab(
  peopleCount: number,
  agentsCount: number,
): KinPeoplePickerTab {
  return peopleCount === 0 && agentsCount > 0 ? "agents" : "people";
}

/** Filters teammates by display name or optional handle. */
export function kinFilterPeople<
  P extends { readonly displayName: string; readonly handle?: string | null | undefined },
>(people: ReadonlyArray<P>, query: string): ReadonlyArray<P> {
  const words = query.trim().toLocaleLowerCase();
  if (words === "") return people;
  return people.filter(
    (person) =>
      person.displayName.toLocaleLowerCase().includes(words) ||
      (person.handle != null && person.handle.toLocaleLowerCase().includes(words)),
  );
}

/** Filters agents by name or intro text. */
export function kinFilterAgents<A extends Pick<KinNewChatAgent, "name" | "intro">>(
  agents: ReadonlyArray<A>,
  query: string,
): ReadonlyArray<A> {
  const words = query.trim().toLocaleLowerCase();
  if (words === "") return agents;
  return agents.filter(
    (agent) =>
      agent.name.toLocaleLowerCase().includes(words) ||
      (agent.intro !== null && agent.intro.toLocaleLowerCase().includes(words)),
  );
}

/** Why a teammate's chat didn't open, in Kin's words for each kind of failure. */
export const kinPeopleChatProblem = (error: unknown) =>
  kinFailureText(error, "Couldn't open that chat.", {
    refused: "You can't message this person.",
    gone: KIN_PERSON_GONE_LINE,
  });

/** The other person in a chat between two people; null for any other chat. */
export function kinPeopleChatWith(
  chat: Pick<KinChatSummary, "kind" | "teamId" | "members">,
  me: ReadonlySet<string>,
): KinPersonId | null {
  if (!kinIsPeopleChat(chat)) return null;
  for (const member of chat.members)
    if (member.principal._tag === "person" && !me.has(member.principal.personId))
      return member.principal.personId;
  return null;
}

/** Whether this is a direct chat with that agent, still in it. */
export const kinIsDirectChatWith = (
  chat: Pick<KinChatSummary, "kind" | "members">,
  agentId: KinAgentId,
): boolean =>
  chat.kind === "direct" &&
  chat.members.some(
    (member) =>
      member.leftAt === null &&
      member.principal._tag === "agent" &&
      member.principal.agentId === agentId,
  );

/** Why an agent's chat didn't open, in Kin's words for each kind of failure. */
export const kinAgentChatProblem = (error: unknown) =>
  kinFailureText(error, "Couldn't open that chat.", {
    refused: "You can't message this agent.",
    gone: "That agent is no longer here.",
  });

/** Who the viewer can start a chat with: everyone else still on the team, by name. */
export function kinMessageablePeople<
  P extends {
    readonly personId: KinPersonId;
    readonly displayName: string;
    readonly removed?: true | undefined;
  },
>(people: ReadonlyArray<P>, me: KinPersonId | null): ReadonlyArray<P> {
  return people
    .filter((person) => person.personId !== me && person.removed !== true)
    .sort((one, other) => one.displayName.localeCompare(other.displayName));
}

/** An agent in the new-chat list: its name, and what teammates see about it when its owner wrote it. */
export interface KinNewChatAgent {
  readonly agentId: KinAgentId;
  readonly name: string;
  readonly intro: string | null;
}

type KinNewChatLeads = {
  readonly leads: ReadonlyArray<
    Pick<KinLeadsListResult["leads"][number], "agentId" | "name"> & { readonly retired?: unknown }
  >;
  readonly contacts?:
    | ReadonlyArray<
        Pick<
          NonNullable<KinLeadsListResult["contacts"]>[number],
          "agentId" | "name" | "intro" | "ownerName"
        >
      >
    | undefined;
  readonly messageable?: KinLeadsListResult["messageable"];
};

/**
 * The agents a new chat lists: every one the host says the viewer may message, or on an older host
 * their own live agents and the agents they already have a chat with.
 */
function kinListedAgents(leads: KinNewChatLeads | null) {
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
export function kinMessageableAgents(
  leads: KinNewChatLeads | null,
): ReadonlyArray<KinNewChatAgent> {
  return kinListedAgents(leads).map(kinNewChatAgent);
}

const kinNewChatAgent = (agent: {
  readonly agentId: KinAgentId;
  readonly name: string;
  readonly intro: string;
}): KinNewChatAgent => ({
  agentId: agent.agentId,
  name: agent.name,
  intro: agent.intro.trim() === "" ? null : agent.intro.trim(),
});

/**
 * Everyone the viewer can start a chat with: people first, then every agent they may message.
 * Each kind is headed only when both show. `agentsNote` says who else reads a chat with an agent
 * that isn't the viewer's own.
 */
export function kinNewChatList<
  P extends {
    readonly personId: KinPersonId;
    readonly displayName: string;
    readonly removed?: true | undefined;
  },
>(people: ReadonlyArray<P>, me: KinPersonId | null, leads: KinNewChatLeads | null) {
  const persons = kinMessageablePeople(people, me);
  const own = new Set((leads?.leads ?? []).map((lead) => lead.agentId));
  const listed = kinListedAgents(leads);
  const agents = listed.map(kinNewChatAgent);
  const owners = new Set(
    listed.filter((agent) => !own.has(agent.agentId)).map((agent) => agent.ownerName),
  );
  const [owner] = owners;
  const headed = persons.length > 0 && agents.length > 0;
  return {
    people: persons,
    agents,
    peopleTitle: headed ? KIN_PEOPLE_CHAT.people : null,
    agentsTitle: headed ? KIN_PEOPLE_CHAT.agents : null,
    agentsNote:
      owners.size === 0 ? null : kinLeadOwnerSeesLine(owners.size === 1 ? owner : undefined),
  };
}
