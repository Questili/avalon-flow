import {
  KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS,
  KIN_COMPANY_CHAT_TEAM_ID,
  kinInvoiceChatRecordId,
  kinIsPeopleChat,
  type KinAgentId,
  type KinChatId,
  type KinChatMembersResult,
  type KinChatsSettleAfterHours,
  type KinOrgId,
  type KinChatSummary,
  type KinPersonProfile,
} from "@t3tools/contracts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { KIN_RETIRED_LABEL, kinRetiredDirectAgentId } from "./kinAgentRetire.ts";
import { kinAttachmentSummary } from "./kinAttachments.ts";
import { kinNoAgentNoticeOver } from "./kinChatFeed.ts";
import {
  kinThreadGroups,
  kinThreadStatus,
  type KinInboxView,
  type KinThreadStatus,
} from "./kinInboxModel.ts";
import { kinMessageableAgents, kinPeopleChatWith, type KinNewChatAgent } from "./kinPeopleChat.ts";
import {
  kinChatRowLabel,
  kinChatRowView,
  type KinChatRowView,
  type KinDirectory,
} from "./kinScreenState.ts";
import { KIN_AGENTS_PAGE, kinNoticesOnlyChat } from "./kinLeadPresentation.ts";
import { KIN_STOP, type KinPausedAgents } from "./kinStop.ts";

export interface KinChatListRow {
  readonly chat: KinChatSummary;
  readonly view: KinChatRowView;
  /** "You" in "You: on it"; a lead's name only where more than one could have written it. */
  readonly author: string | null;
  readonly preview: string;
  readonly needsYou: boolean;
  readonly working: boolean;
  /** Nobody has written here yet. */
  readonly fresh: boolean;
  /** A direct chat whose agent is retired: kept to read, listed after everything else. */
  readonly retired: boolean;
  /** A direct chat whose agent is paused: messages wait there until it is resumed. */
  readonly paused: boolean;
  /** The company chat, everyone on the team in it: always first. */
  readonly company: boolean;
  /** When the viewer pinned this chat to the top of their list; null when they haven't. */
  readonly pinnedAt: string | null;
}

// A card posted without words has no body to preview, so its id's prefix says what it was.
const CARD_PREVIEWS: ReadonlyArray<readonly [prefix: string, preview: string]> = [
  ["choice:", "Asked you a question"],
  ["chart:", "Sent a chart"],
  ["visual:", "Sent a visual"],
  ["approval:", "Needs your approval"],
  ["task:", "Started a task"],
  ["reminder:", "Reminder"],
  ["scheduled:", "Scheduled task"],
];

function previewOf(
  chat: KinChatSummary,
  view: KinChatRowView,
  waiting: KinInboxView["waiting"],
  paused: KinPausedAgents | null,
): string {
  if (chat.lastLine !== undefined) return view.preview;
  const last = chat.lastMessage;
  if (last === null) return "No messages yet";
  // The host keeps one notice open per company, maybe in another chat: while it is, none is awake.
  if (
    kinNoAgentNoticeOver(last, waiting) &&
    !waiting.some(
      (item) => item.orgId === last.orgId && item.messageId?.startsWith("kin-no-lead:") === true,
    )
  )
    return paused?.every === true ? KIN_AGENTS_PAGE.paused : KIN_STOP.running;
  if (last.withdrawn !== undefined) return "Withdrew a message";
  if (last.status === "deleted") return view.preview;
  if (last.body.trim() === "" && last.widgetId !== null) {
    const { widgetId } = last;
    return CARD_PREVIEWS.find(([prefix]) => widgetId.startsWith(prefix))?.[1] ?? "Sent a card";
  }
  if (last.body.trim() === "" && last.attachments !== undefined)
    return kinAttachmentSummary(last.attachments);
  return view.preview;
}

function pausedDirect(chat: KinChatSummary, paused: KinPausedAgents | null): boolean {
  if (chat.kind !== "direct" || kinNoticesOnlyChat(chat)) return false;
  if (paused === null || paused.agents.size === 0) return false;
  return chat.members.some(
    (member) =>
      member.leftAt === null &&
      member.principal._tag === "agent" &&
      paused.agents.has(member.principal.agentId),
  );
}

/** A paused agent's run can't go on, whatever its last presence line said. */
function workingIn(chat: KinChatSummary, paused: KinPausedAgents | null): boolean {
  if (chat.working !== true) return false;
  if (paused === null || paused.agents.size === 0) return true;
  if (paused.every) return false;
  const agents =
    chat.activeWakeups?.map((wakeup) => wakeup.agentId) ??
    chat.members.flatMap((member) =>
      member.leftAt === null && member.principal._tag === "agent" ? [member.principal.agentId] : [],
    );
  return agents.length === 0 || agents.some((agentId) => !paused.agents.has(agentId));
}

/**
 * A chat between two people whose other person's access was removed, with nothing written since:
 * off the list, its history kept. A new message, or their return, puts it back.
 */
function endedPeopleChat(chat: KinChatSummary, me: ReadonlySet<string>): boolean {
  if (!kinIsPeopleChat(chat)) return false;
  const other = chat.members.find(
    (member) => member.principal._tag === "person" && !me.has(member.principal.personId),
  );
  // Unread words stay listed, so the badge never counts a row that isn't there.
  if (other === undefined || other.leftAt === null || chat.unread > 0) return false;
  const last = chat.lastMessage;
  return last === null || Date.parse(last.createdAt) <= Date.parse(other.leftAt);
}

/**
 * The chat list in one order: chats that wait on the viewer, then working ones, then the rest by
 * latest message, then chats nobody has written in yet, and a retired agent's chats last.
 */
export function kinChatListRows(
  inbox: KinInboxView,
  directory: KinDirectory,
  /** From the agents list (`kinPausedAgents`); null where it isn't read. */
  paused: KinPausedAgents | null = null,
): ReadonlyArray<KinChatListRow> {
  const shown = inbox.rows.filter((row) => !endedPeopleChat(row.chat, directory.me));
  const rows = shown.map((row): KinChatListRow => {
    const view = kinChatRowView(row, directory);
    const retired = kinRetiredDirectAgentId(row.chat, directory.retiredAgents) !== null;
    const fresh = row.chat.lastMessage === null && row.chat.lastLine === undefined;
    // A host can hold several companies: one company's pauses say nothing about another's chats.
    const here = paused?.orgId === undefined || paused.orgId === row.chat.orgId ? paused : null;
    return {
      chat: row.chat,
      view,
      author: view.author === "You" || row.chat.kind !== "direct" ? view.author : null,
      // Nobody is there to say hello to.
      preview:
        retired && fresh ? KIN_RETIRED_LABEL : previewOf(row.chat, view, inbox.waiting, here),
      needsYou: row.fold === "needsYou",
      working: workingIn(row.chat, here),
      fresh,
      retired,
      paused: !retired && pausedDirect(row.chat, here),
      company: row.chat.teamId === KIN_COMPANY_CHAT_TEAM_ID,
      pinnedAt:
        row.chat.members.find(
          (member) =>
            member.leftAt === null &&
            member.principal._tag === "person" &&
            directory.me.has(member.principal.personId),
        )?.pinnedAt ?? null,
    };
  });
  const live = rows.filter((row) => !row.retired && !row.company);
  const settled = (row: KinChatListRow) => row.fresh && !row.needsYou && !row.working;
  return [
    ...rows.filter((row) => row.company),
    ...live.filter((row) => !settled(row)),
    ...live.filter(settled),
    ...rows.filter((row) => row.retired),
  ];
}

/**
 * The list as Needs you and Waiting on others (stalled above covered), then everything else, with
 * each row's status. A retired agent's chat is never waited on.
 */
export function kinChatListGroups(
  rows: ReadonlyArray<KinChatListRow>,
  inbox: Pick<KinInboxView, "rows" | "waitsFor">,
  now: number,
) {
  const waiting = new Map(inbox.rows.map((one) => [one.chat.chatId, one.waitingCount]));
  const statuses = new Map(
    rows.map((row): [KinChatListRow, KinThreadStatus] => [
      row,
      row.retired
        ? "quiet"
        : kinThreadStatus({
            chat: row.chat,
            waitingCount: waiting.get(row.chat.chatId) ?? (row.needsYou ? 1 : 0),
            working: row.working,
            waitsFor: inbox.waitsFor,
            now,
          }),
    ]),
  );
  return { ...kinThreadGroups(rows, (row) => statuses.get(row)!), statuses };
}

/** The list with no chat up still shows this many of the newest, so it never opens on a fold. */
export const KIN_CHATS_UP_AT_LEAST = 3;

export interface KinChatListFold {
  /** The company chat, the chat with the main agent, pinned chats, then any that want a look. */
  readonly up: ReadonlyArray<KinChatListRow>;
  /** The rest, newest first, under one "Settled (N)" line. */
  readonly settled: ReadonlyArray<KinChatListRow>;
  /** Always up, so never offered a pin: the company chat and the chat with the main agent. */
  readonly fixed: ReadonlySet<KinChatId>;
}

const HOUR_MS = 3_600_000;

/** Hours after a chat's newest message before a read chat settles: 12 unless chosen otherwise. */
export const kinChatsSettleAfterHours = (
  profile: Pick<KinPersonProfile, "chatsSettleAfterHours"> | null | undefined,
): KinChatsSettleAfterHours =>
  profile?.chatsSettleAfterHours ?? KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS;

/** Whether a row is the viewer's direct chat with the company's main (Chief of staff) agent. */
export function kinIsMainDeskChat(row: KinChatListRow, mainAgentId: KinAgentId | null): boolean {
  if (row.company || mainAgentId === null || row.chat.kind !== "direct") return false;
  return row.chat.members.some(
    (member) =>
      member.leftAt === null &&
      member.principal._tag === "agent" &&
      member.principal.agentId === mainAgentId,
  );
}

/**
 * Whether a row is a record-linked Discuss breakout (task, invoice, or record thread).
 * Company chat and plain human directs/groups are never classified as breakouts.
 */
export function kinIsBreakoutChat(row: KinChatListRow): boolean {
  if (row.company) return false;
  const { chat } = row;
  return (
    chat.task != null || chat.recordRef != null || kinInvoiceChatRecordId(chat.teamId) !== null
  );
}

/**
 * The few chats on top and the rest settled. A chat stays up while unread, waiting, working,
 * younger than `settleAfterHours`, or in `keptUp` (so nothing moves under a finger); an open
 * task's chat too, so one just written in doesn't vanish, while a done task's settles at once. The main
 * agent is the host's `teamAgentId`, never matched by name.
 */
export function kinChatListFold(
  rows: ReadonlyArray<KinChatListRow>,
  options: {
    readonly mainAgentId: KinAgentId | null;
    readonly keptUp?: ReadonlySet<KinChatId>;
    /** Epoch ms used to measure each chat's newest message age. */
    readonly now: number;
    /** Hours after a chat's newest message before a read chat settles; defaults to 12. */
    readonly settleAfterHours?: KinChatsSettleAfterHours;
  },
): KinChatListFold {
  const { mainAgentId, now } = options;
  const settleWindowMs =
    (options.settleAfterHours ?? KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS) * HOUR_MS;
  const fixed = [
    ...rows.filter((row) => row.company),
    ...rows.filter((row) => kinIsMainDeskChat(row, mainAgentId)),
  ];
  const fixedIds = new Set(fixed.map((row) => row.chat.chatId));
  const rest = rows.filter((row) => !fixedIds.has(row.chat.chatId));
  const pinned = rest
    .flatMap((row) => (row.pinnedAt === null ? [] : [{ row, at: row.pinnedAt }]))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ row }) => row);
  const recent = (row: KinChatListRow) => {
    if (settleWindowMs <= 0 || row.view.sentAt === null) return false;
    const sentMs = Date.parse(row.view.sentAt);
    return !Number.isNaN(sentMs) && now - sentMs < settleWindowMs;
  };
  const taskSettled = (row: KinChatListRow) => {
    const task = row.chat.task;
    if (task === undefined) return false;
    if (task.state !== "done" && task.state !== "dropped") return false;
    if (row.view.unread > 0 && task.closedAt !== null && row.view.sentAt !== null) {
      const closedMs = Date.parse(task.closedAt);
      const sentMs = Date.parse(row.view.sentAt);
      if (!Number.isNaN(closedMs) && !Number.isNaN(sentMs) && sentMs > closedMs) return false;
    }
    return true;
  };
  const comesUp = (row: KinChatListRow) => {
    if (taskSettled(row)) return false;
    return (
      row.view.unread > 0 ||
      row.needsYou ||
      row.working ||
      recent(row) ||
      options.keptUp?.has(row.chat.chatId) === true
    );
  };
  const loose = rest.filter((row) => row.pinnedAt === null);
  const up = [...fixed, ...pinned, ...loose.filter(comesUp)];
  const settled = loose.filter((row) => !comesUp(row));
  return up.length === 0
    ? {
        up: settled.slice(0, KIN_CHATS_UP_AT_LEAST),
        settled: settled.slice(KIN_CHATS_UP_AT_LEAST),
        fixed: fixedIds,
      }
    : { up, settled, fixed: fixedIds };
}

export interface KinChatListSections {
  /** Viewer's Chief of staff DM (main desk). */
  readonly mainDesk: ReadonlyArray<KinChatListRow>;
  /** Active record-linked Discuss chats (tasks, invoices, records). */
  readonly activeBreakouts: ReadonlyArray<KinChatListRow>;
  /** Remaining active directs, groups, and company chat. */
  readonly teamChats: ReadonlyArray<KinChatListRow>;
  /** Existing folded/settled chats. */
  readonly settled: ReadonlyArray<KinChatListRow>;
}

/**
 * Splits a folded chat list into Main desk, Active breakouts, Team & chats, and Settled
 * while preserving fixed/pinned ordering and recency within each section.
 */
export function kinChatListSections(
  fold: KinChatListFold,
  mainAgentId: KinAgentId | null,
): KinChatListSections {
  const orderedUp = kinChatListRowsByRecency(fold.up, fold.fixed);
  const settled = kinChatListRowsByRecency(fold.settled, fold.fixed);
  const mainDesk: Array<KinChatListRow> = [];
  const activeBreakouts: Array<KinChatListRow> = [];
  const teamChats: Array<KinChatListRow> = [];
  for (const row of orderedUp) {
    if (kinIsMainDeskChat(row, mainAgentId)) mainDesk.push(row);
    else if (kinIsBreakoutChat(row)) activeBreakouts.push(row);
    else teamChats.push(row);
  }
  return { mainDesk, activeBreakouts, teamChats, settled };
}

/** Subtle section headers and Quick drop shortcut copy shared by web and phone chat lists. */
export const KIN_CHATS_SECTIONS = {
  mainDesk: msg("Main desk"),
  activeBreakouts: msg("Active breakouts"),
  teamChats: msg("Team & chats"),
  quickDrop: msg("Quick drop"),
  quickDropLabel: msg("Open Chief of staff to drop a note or file"),
} as const;

const rowActivityAt = (row: KinChatListRow) => row.chat.lastMessageAt ?? row.chat.createdAt;

/**
 * One unified list sorted by recency: fixed chats (company, main agent) and pinned chats stay
 * first in their order, and the rest follow newest activity first without "Needs you" sub-groups.
 */
export function kinChatListRowsByRecency(
  rows: ReadonlyArray<KinChatListRow>,
  fixed: ReadonlySet<KinChatId>,
): ReadonlyArray<KinChatListRow> {
  const top: Array<KinChatListRow> = [];
  const rest: Array<KinChatListRow> = [];
  for (const row of rows) {
    if (fixed.has(row.chat.chatId) || row.pinnedAt !== null) top.push(row);
    else rest.push(row);
  }
  rest.sort((a, b) => {
    if (a.retired !== b.retired) return Number(a.retired) - Number(b.retired);
    const activity = rowActivityAt(b).localeCompare(rowActivityAt(a));
    return activity !== 0 ? activity : a.chat.chatId.localeCompare(b.chat.chatId);
  });
  return [...top, ...rest];
}

/** Match conversation names in this company's inbox, including chats behind the Settled fold. */
export function kinChatListMatches(fold: KinChatListFold, orgId: KinOrgId, query: string) {
  const words = query.trim().toLocaleLowerCase();
  if (!words) return [];
  return [...fold.up, ...fold.settled].filter(
    ({ chat, view }) =>
      chat.orgId === orgId &&
      (view.title?.toLocaleLowerCase().includes(words) ||
        chat.task?.title.toLocaleLowerCase().includes(words)),
  );
}

/** Choices for when a read chat moves under Settled, shared by web and phone. */
export const KIN_CHATS_SETTLE_OPTIONS: ReadonlyArray<{
  readonly hours: KinChatsSettleAfterHours;
  readonly label: string;
}> = [
  { hours: 0, label: msg("Right away") },
  { hours: 6, label: msg("After 6 hours") },
  { hours: 12, label: msg("After 12 hours") },
  { hours: 24, label: msg("After 24 hours") },
];

/** Settings copy for when a read chat moves under Settled, shared by web and phone. */
export const KIN_CHATS_SETTLE = {
  section: msg({ context: "settings section for chat list preferences" })`Chats`,
  label: msg("Move read chats to Settled"),
  hint: msg(
    "A read chat moves once its newest message is this old. Unread chats and chats that need you always stay up.",
  ),
  failed: msg("Couldn't save that."),
} as const;

/**
 * Who stays up while the list is on screen: who was up when it came into view, and anyone that
 * came up since. The same set back when nothing new came up, so a render can compare it.
 */
export function kinChatsKeptUp(
  kept: ReadonlySet<KinChatId>,
  up: ReadonlyArray<KinChatListRow>,
): ReadonlySet<KinChatId> {
  return up.every((row) => kept.has(row.chat.chatId))
    ? kept
    : new Set([...kept, ...up.map((row) => row.chat.chatId)]);
}

/**
 * Whether a row offers Pin: where the chat's details have the pin switch. Not the rows always on
 * top, a retired agent's chat, or a chat between two people (its header opens the other person).
 */
export function kinChatListRowPinnable(
  row: KinChatListRow,
  fixed: ReadonlySet<KinChatId>,
  me: ReadonlySet<string>,
): boolean {
  return !fixed.has(row.chat.chatId) && !row.retired && kinPeopleChatWith(row.chat, me) === null;
}

/** Beside Pin: puts a read chat back to unread for this person; opening it reads it again. */
export const KIN_CHATS_UNREAD = {
  mark: msg("Mark unread"),
  failed: "Marking this chat unread",
} as const;

/** Mute or unmute a chat's notifications from its row's long press, as from its details. */
export const KIN_CHATS_MUTE = {
  mute: msg({ context: "menu item, silences a chat's notifications" })`Mute`,
  unmute: msg({ context: "menu item, turns a chat's notifications back on" })`Unmute`,
} as const;

/** A read chat with something in it; the host moves the mark back to the last message from someone else. */
export const kinChatListRowMarksUnread = (row: KinChatListRow): boolean =>
  row.view.unread === 0 && !row.fresh;

/** The line over the settled chats on web; T3's shelf header on the phone draws its own. */
export const KIN_CHATS_SETTLED = "Settled";

/** Beside the Settled heading: what it holds, with the viewer's own interval since the newest message. */
export const kinChatsSettledLine = (hours: KinChatsSettleAfterHours) =>
  hours <= 0 ? msg("Chats you've read") : msg`Read, nothing new for ${{ hours }} hours`;

/** Before the first line of what the viewer typed in a chat and hasn't sent, on this device. */
export const KIN_CHATS_DRAFT = msg({
  context: "chat list row, before the start of a message the person hasn't sent yet",
})`Draft`;

/**
 * What a chat's row shows of the viewer's own unsent draft: its first line, else what it holds
 * ("Photo", "2 attachments"); null when the box is empty, so a send or a deletion clears it.
 */
export function kinChatDraftLine(
  draft: {
    readonly text: string;
    readonly attachments: ReadonlyArray<{ readonly type: string }>;
  },
  resolve: M = mSource,
): string | null {
  const line = draft.text
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part !== "");
  if (line !== undefined) return line;
  const count = draft.attachments.length;
  if (count === 0) return null;
  const photos = draft.attachments.every((attachment) => attachment.type === "image");
  if (count > 1) return resolve(photos ? msg`${{ count }} photos` : msg`${{ count }} attachments`);
  return resolve(photos ? msg("Photo") : msg("File"));
}

/** Beside Mute: a pin keeps a chat on top of this person's own list. */
export const KIN_CHATS_PIN = {
  pin: "Pin",
  unpin: "Unpin",
  failed: "Pinning this chat",
  setting: "Pin to top",
  settingDetail: "Keeps this chat on top of your Chats list.",
} as const;

/** "Tech lead, agent. Payments test fixed. 9:30. 3 unread. Working." */
export function kinChatListRowLabel(
  row: KinChatListRow,
  time: (date: Date) => string,
  /** "Draft: Send the proof" where the row shows the viewer's unsent draft in its last line. */
  draft: string | null = null,
): string {
  const label = kinChatRowLabel(
    {
      ...row.view,
      author: draft === null ? row.author : null,
      preview: draft ?? row.preview,
    },
    time,
  );
  return [
    label,
    row.retired && row.preview !== KIN_RETIRED_LABEL ? "Retired." : null,
    row.working ? "Working." : null,
    row.needsYou ? "Needs you." : null,
    row.pinnedAt === null ? null : "Pinned.",
  ]
    .filter((part) => part !== null)
    .join(" ");
}

/**
 * The agents the host lets the viewer message that have no chat with them yet, listed under the
 * chats with what each is for. Not chats: nothing here is unread or raises a badge.
 */
export function kinChatListAgents(
  chats: ReadonlyArray<Pick<KinChatSummary, "kind" | "members">>,
  leads: Parameters<typeof kinMessageableAgents>[0],
  me: ReadonlySet<string>,
): ReadonlyArray<KinNewChatAgent> {
  const talking = new Set(
    chats
      .filter(
        (chat) =>
          chat.kind === "direct" &&
          chat.members.some(
            (member) => member.principal._tag === "person" && me.has(member.principal.personId),
          ),
      )
      .flatMap((chat) =>
        chat.members.flatMap((member) =>
          member.principal._tag === "agent" ? [member.principal.agentId] : [],
        ),
      ),
  );
  return kinMessageableAgents(leads).filter((agent) => !talking.has(agent.agentId));
}

/** Above the agents not yet talked to: each row opens a chat with that agent. */
export const KIN_CHATS_AGENTS_TITLE = "Agents you can message";

/** One line on the first Chats screen until the person dismisses it on this phone. */
export const KIN_CHATS_INTRO = {
  line: "Avalon Flow is your company's assistant: tell one of its agents what you need, and it gets started.",
  dismiss: "Dismiss",
} as const;

/** A teammate's first look, before anyone has started a chat with them. */
export const KIN_TEAMMATE_WELCOME = {
  title: "Welcome to the team",
  detail: "When someone on your team starts a chat with you, it shows up here.",
};

/** Who is in a group, people then agents: "You, Priya, Sam · Chief of staff, Finance". */
export function kinRoomLine(
  members: KinChatMembersResult["members"],
  me: ReadonlySet<string>,
): string {
  const here = members.filter((member) => member.leftAt === null);
  const mine = here.some(
    (member) => member.principal._tag === "person" && me.has(member.principal.personId),
  );
  const others = here.flatMap((member) =>
    member.principal._tag === "person" && !me.has(member.principal.personId)
      ? [member.displayName]
      : [],
  );
  const agents = here
    .filter((member) => member.principal._tag === "agent")
    .map((member) => member.displayName);
  return [[...(mine ? ["You"] : []), ...others].join(", "), agents.join(", ")]
    .filter((part) => part !== "")
    .join(" · ");
}

/** The chat list with no chats yet, for the owner and for a teammate. */
export const KIN_CHATS_EMPTY = {
  title: "No chats yet",
  none: "Chats with your agents show up here.",
  chiefPitch:
    "Start with a Chief of staff: your front door for everything. You chat with it like a colleague, and it passes work to the agents you add later.",
  firstAgent: "Create your first agent",
} as const;
