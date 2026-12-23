import {
  AVALON_GROUP_TITLE_MAX_LENGTH,
  AvalonChatError,
  avalonIsPeopleChat,
  type AvalonAgentId,
  type AvalonChatMembersResult,
  type AvalonLeadsListResult,
  type AvalonMemberId,
  type AvalonPerson,
  type AvalonMessage,
  type AvalonPrincipal,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { AVALON_ACCESS_LABELS, avalonNamesakeHandle } from "./avalonTeam.ts";
import { AVALON_RETIRED_LABEL } from "./avalonAgentRetire.ts";
import { avalonAskRefAskedLine, avalonAskRefStatus } from "./avalonAskBlocks.ts";
import { avalonToolLapsedLine } from "./avalonConnections.ts";
import { avalonAgentAvatar, type AvalonAvatarView } from "./avalonScreenState.ts";
import { avalonFailureText } from "./avalonAnswers.ts";

const NO_AGENTS: ReadonlySet<string> = new Set();

export const AVALON_GROUP_NAME_MAX = AVALON_GROUP_TITLE_MAX_LENGTH;

/** Under the people picker: what they may ask of the group's agents, and of an agent by a task. */
export const AVALON_GROUP_PEOPLE_NOTE =
  "Anyone in a group can talk things through with its agents. Only an owner can have an agent start work in the group. A task given to an agent elsewhere runs with the giver's access, never more.";

type GroupMember = AvalonChatMembersResult["members"][number];

/** A system line as its reader reads it: Avalon's "now manages this group" line in their language. */
export function avalonSystemLineText(
  row: {
    readonly message: Pick<AvalonMessage, "groupManager" | "askRef" | "toolLapsed">;
    readonly text: string;
  },
  resolve: M = mSource,
): string {
  const manager = row.message.groupManager;
  if (manager !== undefined) {
    const { name } = manager;
    return resolve(msg`${{ name }} now manages this group.`);
  }
  if (row.message.toolLapsed !== undefined)
    return avalonToolLapsedLine(row.message.toolLapsed, resolve);
  const asked =
    row.message.askRef !== undefined && "asked" in row.message.askRef
      ? row.message.askRef.asked
      : undefined;
  const text = asked === undefined ? row.text : avalonAskRefAskedLine(asked, resolve);
  const askStatus = avalonAskRefStatus(row.message);
  return askStatus === null ? text : `${text} · ${askStatus}`;
}

/**
 * Whether the viewer is offered a group's rename, answerer, add, remove and delete: whoever the
 * host says runs it. The host decides again on every call.
 */
export function avalonGroupManaged(
  group: Pick<AvalonChatMembersResult, "chat" | "members" | "canManage">,
  viewer: { readonly personId: string | null; readonly ownerLevel: boolean },
): boolean {
  if (group.chat.kind === "direct" || avalonIsPeopleChat(group.chat)) return false;
  const mine = group.members.find(
    (member) =>
      member.leftAt === null &&
      member.principal._tag === "person" &&
      member.principal.personId === viewer.personId,
  );
  if (mine === undefined) return false;
  // The host says who runs it. An older host doesn't say; there only an owner-level maker could.
  return group.canManage ?? (viewer.ownerLevel && mine.role === "owner");
}

/** Whether the viewer is offered Clear: the host says; an older host, whoever runs the group. */
export const avalonGroupClears = (
  group: Pick<AvalonChatMembersResult, "chat" | "members" | "canManage" | "canClear">,
  viewer: { readonly personId: string | null; readonly ownerLevel: boolean },
) => avalonGroupManaged(group, viewer) && (group.canClear ?? true);

/** Whether the viewer is offered Delete: the host says; an older host, whoever runs the group. */
export const avalonGroupDeletes = (
  group: Pick<AvalonChatMembersResult, "chat" | "members" | "canManage" | "canDelete">,
  viewer: { readonly personId: string | null; readonly ownerLevel: boolean },
) => avalonGroupManaged(group, viewer) && (group.canDelete ?? true);

/**
 * The agents a group's form offers: the viewer's own, with their area, then every other agent
 * they may message (a teammate's whole list). The host checks each one again.
 */
export function avalonGroupAgentChoices(
  leads: Pick<AvalonLeadsListResult, "leads" | "messageable" | "contacts">,
): ReadonlyArray<{
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly domain: string | null;
}> {
  const own = leads.leads
    .filter((lead) => lead.retired === undefined)
    .map((lead) => ({
      agentId: lead.agentId,
      name: lead.name,
      domain: lead.domain as string | null,
    }));
  const held = new Set<string>(own.map((lead) => lead.agentId));
  const others = (leads.messageable ?? leads.contacts ?? [])
    .filter((agent) => !held.has(agent.agentId))
    .map((agent) => ({ agentId: agent.agentId, name: agent.name, domain: null }));
  return [...own, ...others];
}

/** A group's name as the host will store it, or what to fix. */
export function avalonGroupNameCheck(
  name: string,
):
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly problem: string } {
  const title = name.trim();
  if (title === "") return { ok: false, problem: "Give the group a name." };
  if (title.length > AVALON_GROUP_NAME_MAX)
    return { ok: false, problem: `Keep the name under ${AVALON_GROUP_NAME_MAX} characters.` };
  return { ok: true, title };
}

const isChatError = Schema.is(AvalonChatError);

/** Why a group change didn't happen; a refusal in the host's words. `doing`: "rename this group". */
export function avalonGroupProblem(error: unknown, doing: string): string {
  if (isChatError(error) && error.reason === "disabled")
    return "Avalon Flow is turned off on this server.";
  return avalonFailureText(error, `Couldn't ${doing}.`, {
    gone: "That group, agent or person is no longer here.",
    device: `This device isn't allowed to ${doing}.`,
  });
}

export interface AvalonGroupMemberView {
  readonly memberId: AvalonMemberId;
  readonly name: string;
  readonly kind: "owner" | "lead" | "person";
  /** "You", "Answers when no one is named", "Runs this group", or nothing. */
  readonly detail: string | null;
  readonly avatar: AvalonAvatarView;
  readonly principal: AvalonPrincipal;
  /** The lead that answers a message naming no one. */
  readonly answers: boolean;
  /** The viewer's own row, which offers no Remove: once out, they can't add themselves back. */
  readonly you: boolean;
  /** An agent its owner retired: still listed, and it answers nothing. */
  readonly retired: boolean;
  /** Holds the chat's task, so the host keeps them in it until the task is handed over. */
  readonly holdsTask: boolean;
  /** Owner level, and the viewer a teammate: the host refuses the viewer's Remove. */
  readonly keptIn: boolean;
}

const avatarOf = (principal: AvalonPrincipal, name: string): AvalonAvatarView =>
  principal._tag === "agent"
    ? avalonAgentAvatar(principal.agentId)
    : { kind: "person", seed: `person:${principal.personId}`, name };

/** A message author's avatar: the same face their chat row and details show. */
export const avalonAuthorAvatar = (
  author:
    | { readonly _tag: "agent"; readonly agentId: string }
    | { readonly _tag: "human"; readonly personId: string },
): AvalonAvatarView =>
  author._tag === "agent"
    ? avalonAgentAvatar(author.agentId)
    : { kind: "person", seed: `person:${author.personId}` };

/** The people and leads in a group, in the host's order: owner, leads, then people. */
export function avalonGroupMemberViews(
  group: AvalonChatMembersResult,
  me: string | null,
  retiredAgents: ReadonlySet<string> = NO_AGENTS,
  resolve: M = mSource,
  people: ReadonlyArray<Pick<AvalonPerson, "personId" | "displayName" | "handle" | "access">> = [],
): ReadonlyArray<AvalonGroupMemberView> {
  const directory = new Map(people.map((person) => [person.personId, person]));
  const rank = (member: GroupMember) =>
    member.principal._tag !== "agent"
      ? member.role === "owner"
        ? 0
        : 3
      : member.principal.agentId === group.chat.leadAgentId
        ? 1
        : 2;
  return (
    group.members
      .filter((member) => member.leftAt === null)
      // The lead that answers leads the leads; the host's order holds within each kind.
      .map((member, index) => ({ member, index }))
      .sort((a, b) => rank(a.member) - rank(b.member) || a.index - b.index)
      .map(({ member }): AvalonGroupMemberView => {
        const { principal } = member;
        const answers = principal._tag === "agent" && principal.agentId === group.chat.leadAgentId;
        const you = principal._tag === "person" && principal.personId === me;
        const retired = principal._tag === "agent" && retiredAgents.has(principal.agentId);
        const person = principal._tag === "person" ? directory.get(principal.personId) : undefined;
        // Group management isn't company ownership. Never infer a company role the directory omitted.
        const personDetail = [
          person ? avalonNamesakeHandle(people, person) : null,
          you ? resolve(msg("You")) : null,
          person?.access ? resolve(AVALON_ACCESS_LABELS[person.access]) : null,
          member.role === "owner" && !you ? resolve(msg("Runs this group")) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        const holder = group.chat.task?.holder;
        const holdsTask =
          holder !== undefined &&
          (holder._tag === "person"
            ? principal._tag === "person" && principal.personId === holder.personId
            : principal._tag === "agent" && principal.agentId === holder.agentId);
        return {
          memberId: member.memberId,
          name: member.displayName,
          kind: principal._tag === "agent" ? "lead" : member.role === "owner" ? "owner" : "person",
          detail: retired
            ? AVALON_RETIRED_LABEL
            : answers
              ? resolve(AVALON_GROUP_FORM.answers)
              : personDetail || null,
          avatar: avatarOf(principal, member.displayName),
          principal,
          answers,
          you,
          retired,
          holdsTask,
          keptIn: group.keptIn?.includes(member.memberId) ?? false,
        };
      })
  );
}

/** "4 members", for the line under a group's name. */
export const avalonGroupCountLabel = (count: number) =>
  count === 1 ? "1 member" : `${count} members`;

/** People's names by member id, so a group's messages say who wrote them. */
export function avalonMemberNames(
  members: ReadonlyArray<GroupMember> | null,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const member of members ?? []) names.set(member.memberId, member.displayName);
  return names;
}

// Mentions: `@Name` of a lead in the group asks that lead to answer.

export interface AvalonMentionCandidate {
  readonly memberId: AvalonMemberId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
}

/** The leads a message in this group can name: the ones still at work. */
export function avalonMentionCandidates(
  members: ReadonlyArray<GroupMember> | null,
  retiredAgents: ReadonlySet<string> = NO_AGENTS,
): ReadonlyArray<AvalonMentionCandidate> {
  return (members ?? []).flatMap((member) =>
    member.leftAt === null &&
    member.principal._tag === "agent" &&
    !retiredAgents.has(member.principal.agentId)
      ? [{ memberId: member.memberId, agentId: member.principal.agentId, name: member.displayName }]
      : [],
  );
}

const MENTION_QUERY_MAX = 40;
const startsMention = (text: string, at: number) => at === 0 || /[\s([{"']/.test(text[at - 1]!);

/**
 * The `@…` being typed at the cursor and the leads it could name; null when there is none.
 * Names hold spaces, so the query runs from the `@` to the cursor and must begin a name.
 */
export function avalonMentionQuery<
  C extends {
    readonly name: string;
    readonly insert?: string;
    readonly also?: string | null;
  } = AvalonMentionCandidate,
>(
  text: string,
  cursor: number,
  candidates: ReadonlyArray<C>,
): {
  readonly start: number;
  readonly matches: ReadonlyArray<C>;
} | null {
  if (candidates.length === 0) return null;
  const before = text.slice(0, cursor);
  const start = before.lastIndexOf("@");
  if (start === -1 || !startsMention(text, start)) return null;
  const query = before.slice(start + 1);
  if (query.length > MENTION_QUERY_MAX || query.includes("\n")) return null;
  const wanted = query.toLowerCase();
  const matches = candidates.filter((candidate) => {
    const name = candidate.name.toLowerCase();
    const insert = (candidate.insert ?? candidate.name).toLowerCase();
    const also = candidate.also?.toLowerCase() ?? null;
    // Typed in full, there is nothing left to offer.
    if (name === wanted || insert === wanted || also === wanted) return false;
    if (name.startsWith(wanted) || insert.startsWith(wanted) || also?.startsWith(wanted))
      return true;
    return !wanted.includes(" ") && name.split(/\s+/).some((word) => word.startsWith(wanted));
  });
  return matches.length === 0 ? null : { start, matches };
}

/**
 * Who a message in this group can name with `@`, as the host reads it: people and agents still in
 * it, never the viewer. A name several members share names all of them, so it is offered once for
 * all and, for each person, by their handle, which names only them.
 */
export interface AvalonMentionTarget {
  readonly key: string;
  readonly name: string;
  /** What goes after the `@`. */
  readonly insert: string;
  /** The handle that names only this person, where their name is shared. */
  readonly handle: string | null;
  /** How many members this names: more than one for a shared name. */
  readonly names: number;
  /** A unique person's handle: typing it finds them too, and their name goes in. */
  readonly also: string | null;
  readonly avatar: AvalonAvatarView;
}

export function avalonMentionTargets(
  members: ReadonlyArray<GroupMember> | null,
  options: {
    readonly viewerPersonId: string | null;
    readonly retiredAgents?: ReadonlySet<string>;
    /** Each person's handle by person id, from the org's profiles; absent ones can't be singled out. */
    readonly handles?: ReadonlyMap<string, string>;
  },
): ReadonlyArray<AvalonMentionTarget> {
  const retired = options.retiredAgents ?? NO_AGENTS;
  const active = (members ?? []).filter(
    (member) =>
      member.leftAt === null &&
      !(member.principal._tag === "agent" && retired.has(member.principal.agentId)),
  );
  const byName = new Map<string, Array<GroupMember>>();
  for (const member of active) {
    const key = member.displayName.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), member]);
  }
  const isViewer = (member: GroupMember) =>
    member.principal._tag === "person" && member.principal.personId === options.viewerPersonId;
  const targets: Array<AvalonMentionTarget> = [];
  for (const [key, sharing] of byName) {
    const others = sharing.filter((member) => !isViewer(member));
    const [first] = others;
    if (first === undefined) continue;
    if (sharing.length === 1) {
      targets.push({
        key: first.memberId,
        name: first.displayName,
        insert: first.displayName,
        handle: null,
        names: 1,
        also:
          first.principal._tag === "person"
            ? (options.handles?.get(first.principal.personId)?.trim() ?? null) || null
            : null,
        avatar: avatarOf(first.principal, first.displayName),
      });
      continue;
    }
    targets.push({
      key: `all:${key}`,
      name: first.displayName,
      insert: first.displayName,
      handle: null,
      names: sharing.length,
      also: null,
      // Several members: a group's face, never one of theirs.
      avatar: { kind: "group", seed: `mention:${key}` },
    });
    for (const member of others) {
      if (member.principal._tag !== "person") continue;
      const handle = options.handles?.get(member.principal.personId)?.trim() ?? "";
      if (handle === "" || byName.has(handle.toLowerCase())) continue;
      targets.push({
        key: member.memberId,
        name: member.displayName,
        insert: handle,
        handle,
        names: 1,
        also: null,
        avatar: avatarOf(member.principal, member.displayName),
      });
    }
  }
  // A shared name leads: it is the one entry a person can't reach by typing a handle.
  return [...targets].sort((a, b) => Number(b.names > 1) - Number(a.names > 1));
}

/** Under a suggestion whose name is shared: "Names both" or "Names all 3". */
export function avalonMentionSharedText(names: number, resolve: M = mSource): string {
  return names === 2 ? resolve(msg("Names both")) : resolve(msg`Names all ${{ count: names }}`);
}

/** The text with the `@…` at `start` replaced by the lead's name, and where the cursor lands. */
export function avalonApplyMention(
  text: string,
  start: number,
  cursor: number,
  name: string,
): { readonly text: string; readonly cursor: number } {
  const inserted = `@${name} `;
  const rest = text.slice(cursor).replace(/^ /, "");
  return { text: text.slice(0, start) + inserted + rest, cursor: start + inserted.length };
}

/** Making or changing a group: who answers and who can still be added. */
export const AVALON_GROUP_FORM = {
  newGroup: "New group",
  addTo: "Add to group",
  readers: msg("Who can read new messages"),
  addMembers: "Add agents or people",
  inviteReaders: msg("Invite invoice readers"),
  invoiceInvite: msg(
    "Only people who can read this invoice can join. They see messages sent after they join.",
  ),
  invoiceFull: msg("No other invoice readers to invite."),
  nameAnother: "Name another agent with @ in a message to ask it instead.",
  noAgent: "No agent is in this group, so messages here get no answer from one.",
  closeDetail: "The group closes for everyone in it. This can't be undone.",
  removeDetail: (name: string, agent: boolean) =>
    agent
      ? `${name} stops answering here. You can add it back any time.`
      : `${name} stops seeing this group and its files. You can add them back any time.`,
  allAdded: "Every agent and person you could add is already in this group.",
  loading: "Loading your agents and people…",
  answersHint: msg(
    "The first agent you choose coordinates general questions. Mention an agent with @ to ask them directly. You can change the coordinator in group details.",
  ),
  answers: msg("Group coordinator"),
  onlyWhenNamed: msg("Only when named"),
  onlyWhenNamedHint: msg(
    "A message that names no agent gets no answer. Name one with @ to ask it.",
  ),
  stepOf: (step: number, total: number) => msg`Step ${{ step }} of ${{ total }}`,
  stepNameTitle: msg("Name your group"),
  stepNameHint: msg("Choose a clear name for this group chat."),
  stepPeopleTitle: msg("Add people"),
  stepPeopleHint: msg("Optional. You can add teammates now or later."),
  stepAgentsTitle: msg("Add agents"),
  stepAgentsHint: msg("Optional. Pick agents to help in this group."),
  searchPeople: msg("Search people"),
  searchAgents: msg("Search agents"),
  noMatchingPeople: msg("No matching people"),
  noMatchingAgents: msg("No matching agents"),
  tryDifferentName: msg("Try a different name."),
  noTeammatesYet: msg("No teammates to add yet"),
  noTeammatesYetDetail: msg("You can create the group now and invite teammates later."),
  noAgentsYet: msg("No agents to add yet"),
  noAgentsYetDetail: msg("You can create the group now and add agents later."),
  everyoneHere: msg("Everyone is already here"),
  groupNameLabel: msg("Group name"),
  coordinator: msg("Coordinator"),
  makeCoordinator: msg("Make coordinator"),
  next: msg("Next"),
  back: msg("Back"),
  skip: msg("Skip"),
  create: msg("Create"),
  createGroup: msg("Create group"),
  selectedCount: (count: number) => msg`${{ count }} selected`,
  showMore: (remaining: number) => msg`Show more (${{ remaining }})`,
} as const;

export const AVALON_GROUP_PICKER_PAGE_SIZE = 25;

/** Moves a selected agent to index 0 so it becomes the group's coordinator. */
export function avalonGroupPromoteCoordinator(
  agentIds: ReadonlyArray<AvalonAgentId>,
  agentId: AvalonAgentId,
): ReadonlyArray<AvalonAgentId> {
  if (agentIds[0] === agentId) return agentIds;
  return [agentId, ...agentIds.filter((held) => held !== agentId)];
}

/** Case-insensitive filter for group picker entries by display name and optional secondary text. */
export function avalonGroupFilterItems<Item>(
  items: ReadonlyArray<Item>,
  query: string,
  fields: (item: Item) => ReadonlyArray<string | null | undefined>,
): ReadonlyArray<Item> {
  const words = query.trim().toLocaleLowerCase();
  if (words === "") return items;
  return items.filter((item) =>
    fields(item).some((field) => field != null && field.toLocaleLowerCase().includes(words)),
  );
}
