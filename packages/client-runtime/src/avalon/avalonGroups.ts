import {
  AVALON_GROUP_TITLE_MAX_LENGTH,
  AvalonChatError,
  avalonIsPeopleChat,
  type AvalonAgentId,
  type AvalonChatMembersResult,
  type AvalonMemberId,
  type AvalonPerson,
  type AvalonPersonId,
  type AvalonMessage,
  type AvalonPrincipal,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type { AvalonPeopleListResult } from "@t3tools/contracts/avalonPeople";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import {
  AVALON_ACCESS_LABELS,
  avalonNamesakeHandle,
  avalonPickablePeople,
  avalonPickLine,
} from "./avalonTeam.ts";
import { avalonDomainLabel } from "./avalonLeadPresentation.ts";
import { avalonTaskChatAddsText } from "./avalonTaskDiscuss.ts";
import { AVALON_WORK_ASSIGN } from "./avalonWork.ts";
import { AVALON_RETIRED_LABEL } from "./avalonAgentRetire.ts";
import { avalonAskRefAskedLine, avalonAskRefStatus } from "./avalonAskBlocks.ts";
import { avalonAgentAvatar, type AvalonAvatarView } from "./avalonScreenState.ts";
import { avalonSearchText } from "./avalonSearchText.ts";
import { avalonFailureText } from "./avalonAnswers.ts";

const NO_AGENTS: ReadonlySet<string> = new Set();

export const AVALON_GROUP_NAME_MAX = AVALON_GROUP_TITLE_MAX_LENGTH;

type GroupMember = AvalonChatMembersResult["members"][number];

/** A system line as its reader reads it: Avalon's "now manages this group" line in their language. */
export function avalonSystemLineText(
  row: {
    readonly message: Pick<AvalonMessage, "groupManager" | "askRef">;
    readonly text: string;
  },
  resolve: M = mSource,
): string {
  const manager = row.message.groupManager;
  if (manager !== undefined) {
    const { name } = manager;
    return resolve(msg`${{ name }} now manages this group.`);
  }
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
function avalonGroupAgentChoices(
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
  newGroup: msg("New group"),
  addTo: msg("Add to group"),
  name: msg("Name"),
  /** In the empty name box until someone is picked; then it shows the name the group will get. */
  nameOptional: msg("Optional"),
  search: msg("Search people and agents"),
  picked: msg("Picked"),
  loading: msg("Loading people and agents"),
  loadFailed: msg("Couldn't load everyone"),
  historyFromJoin: msg("They see only messages sent after they join."),
  showEarlier: msg("Show earlier messages"),
  historyEarlier: msg(
    "They also see earlier messages, agents' answers and files, except from when only owners were here.",
  ),
  readers: msg("Who can read new messages"),
  addMembers: "Add agents or people",
  inviteReaders: msg("Invite invoice readers"),
  invoiceFull: msg("No other invoice readers to invite."),
  noAgent: "No agent is in this group, so messages here get no answer from one.",
  closeDetail: "The group closes for everyone in it. This can't be undone.",
  removeDetail: (name: string, agent: boolean) =>
    agent
      ? `${name} stops answering here. You can add it back any time.`
      : `${name} stops seeing this group and its files. You can add them back any time.`,
  answers: msg("Group coordinator"),
  onlyWhenNamed: msg("Only when named"),
  onlyWhenNamedHint: msg(
    "A message that names no agent gets no answer. Name one with @ to ask it.",
  ),
  everyoneHere: msg("Everyone is already here"),
  create: msg("Create"),
  add: msg("Add"),
} as const;

/** Someone the group form can add: a teammate or an agent, in one list. */
export interface AvalonGroupChoice {
  readonly key: string;
  readonly principal: AvalonPrincipal;
  readonly name: string;
  /** "Agent", the handle of a namesake, or "Invited"; null where the name says enough. */
  readonly line: string | null;
  readonly avatar: AvalonAvatarView;
  /** Invited and not joined yet, so shown and not pickable. */
  readonly waiting: boolean;
  /** What a search matches, in lower case. */
  readonly words: string;
}

/**
 * Everyone the form can add, A to Z, with those still to join last. Adding to a group (`group`)
 * leaves out who is in it, and an invoice's chat takes only people who can read the invoice.
 */
export function avalonGroupChoices(
  input: {
    readonly leads: Pick<AvalonLeadsListResult, "leads" | "messageable" | "contacts"> | null;
    readonly people: Pick<AvalonPeopleListResult, "people" | "joined" | "apart"> | null;
    readonly invited: ReadonlyArray<AvalonPersonId>;
    readonly me: ReadonlySet<string>;
    readonly group: Pick<AvalonChatMembersResult, "members" | "invoiceReaders"> | null;
  },
  resolve: M = mSource,
): ReadonlyArray<AvalonGroupChoice> {
  const { leads, people, group } = input;
  const inGroup = new Set<string>(
    (group?.members ?? []).flatMap((member) =>
      member.leftAt !== null
        ? []
        : [
            member.principal._tag === "agent"
              ? member.principal.agentId
              : member.principal.personId,
          ],
    ),
  );
  const readers = group?.invoiceReaders;
  const agents =
    leads === null || readers !== undefined
      ? []
      : avalonGroupAgentChoices(leads).filter((agent) => !inGroup.has(agent.agentId));
  const persons =
    people === null
      ? []
      : avalonPickablePeople(
          people.people.filter(
            (person) =>
              !input.me.has(person.personId) &&
              !inGroup.has(person.personId) &&
              (readers === undefined || readers.includes(person.personId)),
          ),
          people.joined,
          input.invited,
          people.apart,
        );
  const listed = persons.map((entry) => entry.person);
  const choice = (
    principal: AvalonPrincipal,
    name: string,
    line: string | null,
    also: string,
    waiting = false,
  ): AvalonGroupChoice => ({
    key: principal._tag === "agent" ? `agent:${principal.agentId}` : `person:${principal.personId}`,
    principal,
    name,
    line,
    avatar: avatarOf(principal, name),
    waiting,
    words: avalonSearchText(`${name} ${line ?? ""} ${also}`),
  });
  return [
    ...agents.map((agent) => {
      const area = agent.domain === null ? null : avalonDomainLabel(agent.domain);
      const shared = agents.some(
        (other) =>
          other.agentId !== agent.agentId && other.name.toLowerCase() === agent.name.toLowerCase(),
      );
      return choice(
        { _tag: "agent", agentId: agent.agentId },
        agent.name,
        avalonPickLine(resolve(msg("Agent")), shared ? area : null),
        area ?? "",
      );
    }),
    ...persons.map(({ person, invited }) =>
      choice(
        { _tag: "person", personId: person.personId },
        person.displayName,
        avalonPickLine(
          avalonNamesakeHandle(listed, person),
          invited ? AVALON_WORK_ASSIGN.invited : null,
        ),
        person.handle,
        invited,
      ),
    ),
  ].sort((a, b) => Number(a.waiting) - Number(b.waiting) || a.name.localeCompare(b.name));
}

/** The choices a search leaves: every word typed is somewhere in what the row says. */
export function avalonGroupChoicesFound(
  choices: ReadonlyArray<AvalonGroupChoice>,
  query: string,
): ReadonlyArray<AvalonGroupChoice> {
  const typed = avalonSearchText(query).split(" ");
  return choices.filter((choice) => typed.every((word) => choice.words.includes(word)));
}

/**
 * What the form says over the group it adds to: its title, one consequence, and nobody left.
 * `earlier` is whether the host has earlier messages to show, and the form's switch for them.
 */
export function avalonGroupAddWords(
  group: Pick<AvalonChatMembersResult, "chat" | "invoiceReaders" | "canShowEarlier"> | null,
  resolve: M = mSource,
  earlier = false,
) {
  const invoice = group?.invoiceReaders !== undefined;
  const task = group?.chat.task;
  return {
    title: resolve(invoice ? AVALON_GROUP_FORM.inviteReaders : AVALON_GROUP_FORM.addTo),
    // The host puts whoever joins a task's chat on the task too, so that is the one to know.
    line:
      task === undefined
        ? resolve(
            earlier && group?.canShowEarlier === true
              ? AVALON_GROUP_FORM.historyEarlier
              : AVALON_GROUP_FORM.historyFromJoin,
          )
        : avalonTaskChatAddsText(task.title, resolve),
    empty: resolve(invoice ? AVALON_GROUP_FORM.invoiceFull : AVALON_GROUP_FORM.everyoneHere),
  };
}

/**
 * The name a group gets when none is typed: who is in it, the maker last because every member
 * reads the same name. People go by first name unless two share it; "+3" stands for the rest.
 */
export function avalonGroupAutoName(
  picked: ReadonlyArray<Pick<AvalonGroupChoice, "name" | "principal">>,
  maker: string | null,
): string {
  if (picked.length === 0) return "";
  const first = (name: string) => {
    const [word = name] = name.trim().split(/\s+/);
    // "Dr. Rao" isn't "Dr.".
    return word.endsWith(".") ? name.trim() : word;
  };
  const people = [
    ...picked.flatMap((one) => (one.principal._tag === "person" ? [one.name] : [])),
    ...(maker === null ? [] : [maker]),
  ];
  const short = (name: string) =>
    people.filter((other) => first(other) === first(name)).length > 1 ? name.trim() : first(name);
  const names = [
    ...picked.map((one) => (one.principal._tag === "person" ? short(one.name) : one.name.trim())),
    ...(maker === null ? [] : [short(maker)]),
  ];
  for (let shown = names.length; shown > 0; shown -= 1) {
    const rest = names.length - shown;
    const title = `${names.slice(0, shown).join(", ")}${rest === 0 ? "" : ` +${rest}`}`;
    if (title.length <= AVALON_GROUP_NAME_MAX) return title;
  }
  // One name alone is too long; a cut never leaves half of an emoji.
  const cut = names[0]!.slice(0, AVALON_GROUP_NAME_MAX - 10).replace(/[\uD800-\uDBFF]$/, "");
  return names.length === 1 ? `${cut}…` : `${cut}… +${names.length - 1}`;
}
