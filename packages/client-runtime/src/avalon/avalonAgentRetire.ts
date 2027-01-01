import type {
  AvalonChatSummary,
  AvalonMessage,
  AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonLeadProfile,
  AvalonLeadsListResult,
  AvalonManagedLead,
} from "@t3tools/contracts/avalonLead";
import { avalonWhenFormat } from "@t3tools/contracts/avalonWhen";
import { avalonFailureText } from "./avalonAnswers.ts";

export const AVALON_RETIRE_ACTION = "Retire agent";
export const AVALON_RESTORE_ACTION = "Restore";
export const AVALON_RETIRED_LABEL = "Retired";

/** The agents the host marks retired: their names still resolve, and nothing new reaches them. */
export function avalonRetiredAgentIds(
  orgs: AvalonOrgsListResult | null,
  orgId?: string | null,
): ReadonlySet<string> {
  const retired = new Set<string>();
  for (const org of orgs?.orgs ?? []) {
    if (orgId != null && org.orgId !== orgId) continue;
    for (const agent of org.agents) if (agent.retired) retired.add(agent.agentId);
  }
  return retired;
}

/** Every agent this person manages: the ones they have a chat with, then the company's others. */
export const avalonManagedAgents = (
  list: Pick<AvalonLeadsListResult, "leads" | "unopened">,
): ReadonlyArray<AvalonManagedLead> =>
  list.unopened === undefined ? list.leads : [...list.leads, ...list.unopened];

/** The owner's agents as the list shows them: the ones at work, then the retired ones. */
export function avalonAgentGroups(leads: ReadonlyArray<AvalonManagedLead>): {
  readonly active: ReadonlyArray<AvalonManagedLead>;
  readonly retired: ReadonlyArray<AvalonManagedLead>;
} {
  return {
    active: leads.filter((lead) => lead.retired === undefined),
    retired: leads.filter((lead) => lead.retired !== undefined),
  };
}

/** Said in place of Retire on the owner's only active agent: the host keeps one. */
function avalonRetireOnlyAgentLine(name: string): string {
  return `${name} is your only active agent, so it can't be retired. Add another agent first.`;
}

/** Whether Retire is offered on this agent, and what to say when it isn't. */
export function avalonRetireOffer(
  lead: Pick<AvalonLeadProfile, "name">,
  activeCount: number,
): { readonly offered: true } | { readonly offered: false; readonly why: string } {
  return activeCount > 1
    ? { offered: true }
    : { offered: false, why: avalonRetireOnlyAgentLine(lead.name) };
}

/** The one confirmation before an agent is retired: what stops, what is kept, and the way back. */
export function avalonRetireCopy(name: string): {
  readonly title: string;
  readonly detail: string;
  readonly confirm: string;
} {
  return {
    title: `Retire ${name}?`,
    detail: `${name} stops what it's doing now, including any coding work it started, and anything it asked you to approve is cancelled. Its reminders and scheduled tasks are put on hold. Its chats, what it remembers and the tasks it has are kept, and you can restore it any time.`,
    confirm: AVALON_RETIRE_ACTION,
  };
}

export const AVALON_RETIRE_NEXT_CHOOSE = "Choose an agent";
export const AVALON_RETIRE_NEXT_TEAM_AGENT = "Who should the team talk to instead?";

/**
 * Retiring the team agent needs the one teammates talk to instead: the other active agents, or
 * null when this one isn't the team agent and nothing needs choosing.
 */
export function avalonNextTeamAgentChoices(
  list: Pick<AvalonLeadsListResult, "leads" | "unopened" | "teamAgentId">,
  agentId: string,
): ReadonlyArray<AvalonManagedLead> | null {
  if (list.teamAgentId !== agentId) return null;
  return avalonManagedAgents(list).filter(
    (lead) => lead.retired === undefined && lead.agentId !== agentId,
  );
}

/** What restoring does, said beside Restore and before a restore from a list. */
export function avalonRestoreCopy(name: string): {
  readonly title: string;
  readonly detail: string;
  readonly confirm: string;
} {
  return {
    title: `Restore ${name}?`,
    detail: `${name} comes back to its chats, and its reminders and scheduled tasks start again. Work that was stopped and approvals that were cancelled don't come back.`,
    confirm: AVALON_RESTORE_ACTION,
  };
}

const dayFormat = avalonWhenFormat("date");
const dayYearFormat = avalonWhenFormat("dateYear");

const yearFormat = avalonWhenFormat("year");

/** "Retired today", "Retired 11 Nov", "Retired 11 Nov 2025". */
export function avalonRetiredWhen(at: string | undefined, nowMs: number): string {
  const when = at === undefined ? Number.NaN : Date.parse(at);
  if (Number.isNaN(when)) return AVALON_RETIRED_LABEL;
  if (dayYearFormat.format(when) === dayYearFormat.format(nowMs)) return "Retired today";
  const sameYear = yearFormat.format(when) === yearFormat.format(nowMs);
  return `Retired ${(sameYear ? dayFormat : dayYearFormat).format(when)}`;
}

const reasonOf = (error: unknown) =>
  typeof error === "object" && error !== null && "reason" in error ? error.reason : null;

/** Why retiring was refused, in the owner's terms. The host's own message never reaches the screen. */
export function avalonRetireProblem(error: unknown, name: string): string {
  if (reasonOf(error) === "invalid_state") return avalonRetireOnlyAgentLine(name);
  return avalonFailureText(error, `Couldn't retire ${name}.`, {
    refused: "Only the person who set up this agent can retire it.",
    gone: "This agent is no longer here.",
    busy: "Agents aren't running right now.",
  });
}

/** Why restoring was refused, in the owner's terms. */
export function avalonRestoreProblem(error: unknown, name: string): string {
  if (reasonOf(error) === "conflict")
    return "An active agent already uses this name. Rename one first.";
  return avalonFailureText(error, `Couldn't restore ${name}.`, {
    refused: "Only the person who set up this agent can restore it.",
    gone: "This agent is no longer here.",
  });
}

/** A direct chat's agent when it is retired; null for a group or an agent still at work. */
export function avalonRetiredDirectAgentId(
  chat: Pick<AvalonChatSummary, "kind" | "members"> | undefined,
  retired: ReadonlySet<string>,
): string | null {
  if (chat === undefined || chat.kind !== "direct" || retired.size === 0) return null;
  for (const member of chat.members) {
    if (member.leftAt !== null || member.principal._tag !== "agent") continue;
    if (retired.has(member.principal.agentId)) return member.principal.agentId;
  }
  return null;
}

/** The one line where the composer was, in a retired agent's chat. */
export function avalonRetiredChatLine(name: string | null, canRestore: boolean): string {
  const who = name ?? "This agent";
  return canRestore
    ? `${who} is retired, so it won't see new messages. Restore it to pick up where you left off.`
    : `${who} has been retired, so it won't see new messages.`;
}

/**
 * What a retired agent's empty chat says: never written in, or cleared. The line over the
 * composer already says it is retired, so this says only what the chat holds.
 */
export function avalonRetiredEmptyChat(name: string): {
  readonly title: string;
  readonly detail: string;
} {
  return { title: "No messages", detail: `There's nothing here from you or ${name}.` };
}

/** Said in a group whose answering agent is retired: nobody answers until another is picked. */
export function avalonRetiredGroupLine(name: string, canChoose: boolean): string {
  const said = `${name} is retired, so messages that name no one go unanswered.`;
  return canChoose ? `${said} Choose who answers in the group's details.` : said;
}

/** A group's answering agent by name when it is retired; null while it still answers. */
export function avalonRetiredGroupAnswerer(
  group: {
    readonly chat: { readonly leadAgentId?: string | null | undefined };
    readonly members: ReadonlyArray<{
      readonly leftAt: string | null;
      readonly displayName: string;
      readonly principal:
        | { readonly _tag: "agent"; readonly agentId: string }
        | { readonly _tag: "person" };
    }>;
  } | null,
  retired: ReadonlySet<string> | undefined,
): string | null {
  const agentId = group?.chat.leadAgentId;
  if (group == null || agentId == null || retired?.has(agentId) !== true) return null;
  const member = group.members.find(
    (held) =>
      held.leftAt === null && held.principal._tag === "agent" && held.principal.agentId === agentId,
  );
  return member?.displayName ?? null;
}

/** The retired agent a message's card belongs to, by name; null while its agent is at work. */
export function avalonHeldCardAgent(
  author: AvalonMessage["author"],
  viewer: {
    readonly agentNames: ReadonlyMap<string, string>;
    readonly retiredAgents?: ReadonlySet<string>;
  },
  /** The chat's own agent when it is a retired agent's direct chat: Avalon's cards there are its. */
  directRetired: string | null,
): string | null {
  if (author._tag !== "agent") return directRetired;
  return viewer.retiredAgents?.has(author.agentId) === true
    ? (viewer.agentNames.get(author.agentId) ?? "this agent")
    : null;
}

/** Said on a reminder or scheduled task of a retired agent, in place of when it next runs. */
export function avalonHeldLine(name: string): string {
  return `On hold while ${name} is retired.`;
}
