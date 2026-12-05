import type {
  KinBlock,
  KinBlockGroup,
  KinBlockRuleId,
  KinBlocksRecentInput,
  KinBlocksTopInput,
  KinMessage,
  KinWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import { KIN_RETRY } from "./kinAnswers.ts";
import type { kinGuardedRead } from "./kinClient.ts";

export interface KinBlockRule {
  /** A few words for the rule. */
  readonly name: string;
  /** What it stops, in plain words. */
  readonly stops: string;
  /** The line the agent or person was shown, with its blanks in brackets; null when it was silent. */
  readonly shown: string | null;
}

const ISSUE_ONLY =
  "This turn can only read this repo's code with kin_github_read and post its one comment on this issue with kin_github_comment. Nothing else ran.";
const BILLS_ONLY = "This turn only answers bills: bill_read or bill_cut.";
const SHARED_SESSION =
  "Blocked: other people can read this chat, so it has no shell. Ask the owner in their own chat.";
const BUILTIN_CONFINE = "A built-in tool can be denied without a reason from Avalon Flow.";

/**
 * Every rule the host records a block for (`apps/server/src/kin/blocks`), and the line it shows.
 * The wording is the host's; change it there first, then here.
 */
export const KIN_BLOCK_RULES: Readonly<Record<KinBlockRuleId, KinBlockRule>> &
  Readonly<Record<string, KinBlockRule>> = {
  "session.none": {
    name: "No owner's turn",
    stops: "Shell and file tools in a session no owner's turn backs.",
    shown:
      "Blocked: no owner's turn backs this session, so it has no shell. Ask the owner in their own chat.",
  },
  "session.approved": {
    name: "Approved draft only",
    stops: "Shell, file edits, web fetch and sub-agents while a turn makes an approved draft.",
    shown:
      "Blocked: this turn only makes the draft the owner approved, so it has no shell, file edits, web fetch or sub-agents.",
  },
  "session.aborted": {
    name: "Someone joined",
    stops: "The rest of a turn after another person joined the chat.",
    shown:
      "Blocked: someone else joined this chat, so this turn stopped. Ask the owner in their own chat.",
  },
  "session.shared": {
    name: "Shared chat",
    stops: "The shell in a chat other people can read.",
    shown: `${SHARED_SESSION} ${BUILTIN_CONFINE}`,
  },
  "session.answer": {
    name: "Answer from outside",
    stops: "Coding tools in a turn that carries a question answer from outside the owner's chat.",
    shown:
      "Blocked. This turn carries a question answer from outside the owner's own conversation. Ask the owner to start the work in a fresh turn.",
  },
  "session.outside": {
    name: "Read outside content",
    stops: "The shell after a turn read a web page, mail or another outside text.",
    shown:
      "Blocked: this turn read outside content, so it has no shell now. Ask the owner to start it in a fresh turn.",
  },
  "session.bills": {
    name: "Bills turn",
    stops: "Anything but reading and cutting bills in a bills turn.",
    shown: `${BILLS_ONLY} ${BUILTIN_CONFINE}`,
  },
  "session.triage": {
    name: "Issue triage turn",
    stops: "Anything but reading the repo and one comment in an issue triage turn.",
    shown: `${ISSUE_ONLY} ${BUILTIN_CONFINE}`,
  },
  "session.review": {
    name: "Review turn",
    stops: "Anything but the diff and one review in a pull request review turn.",
    shown: `Web search: “This review has no web search.” Other built-ins: “${SHARED_SESSION}” ${BUILTIN_CONFINE}`,
  },
  "session.other": {
    name: "Other session refusal",
    stops: "A provider tool was denied for a reason this record cannot identify.",
    shown: "The record does not identify which refusal the agent received.",
  },
  "tool.other_machine": {
    name: "Another machine",
    stops: "Sending work to another machine.",
    shown:
      "Avalon Flow's work stays on this server, so this call can't go to another machine; leave out environmentId to delegate or do it here.",
  },
  "tool.review": {
    name: "Review turn",
    stops: "Any tool but the diff and one review in a pull request review turn.",
    shown:
      "This turn can only read this pull request's diff with kin_github_diff and post its one review on it with kin_github_review. Nothing else ran.",
  },
  "tool.bills": {
    name: "Bills turn",
    stops: "Any tool but bill_read and bill_cut in a bills turn.",
    shown: BILLS_ONLY,
  },
  "tool.approved": {
    name: "Approved draft only",
    stops: "Any other tool while a turn makes an approved draft.",
    shown:
      "The agent was told to make only the approved draft, that Avalon Flow had already made it, to save the post first, to make one row, or to use only the approved words. This record does not distinguish those cases.",
  },
  "tool.shared": {
    name: "Shared chat",
    stops: "Tools that need a chat only the owner and co-owners read.",
    shown:
      "“Nothing was done or saved: other people read this chat, and this needs a chat only the owner and co-owners read.” For a money-in check: “Only the owner or a co-owner can check money received against the bank, in their own chat with you.”",
  },
  "tool.private_repo": {
    name: "Read a private repo",
    stops: "Anything but answering here after a turn read a repo for this chat.",
    shown:
      "This turn read a repo for [this chat or person], so it can only answer [here or that person here]. Anything else waits for [the next message or that person's next message].",
  },
  "tool.outside": {
    name: "Read a connected service",
    stops: "Writes and sends after a turn read text from a connected service.",
    shown:
      "The agent was told that outside text stopped the action. For a schedule it was told to ask for the owner’s own message; for edits it was told the previous message stays as it is. This record does not distinguish those cases.",
  },
  "tool.private": {
    name: "Someone's own mailbox",
    stops: "Saving or sharing what came from a person's own mailbox.",
    shown:
      "The agent was told to put the information to the mailbox’s owner in their own chat, that it cannot save it to memory, or that the host couldn’t check the turn's mailbox privacy. No mailbox details are recorded.",
  },
  "tool.helper_model": {
    name: "Helper model",
    stops: "Starting a delegated task on a model agents may not use.",
    shown:
      "“Avalon Flow didn't start this task on [target]: [reason]. Nothing started, and no one was told.” If the check itself failed, the agent was told to leave target.model and target.providerInstanceId out.",
  },
  "tool.section": {
    name: "Section off",
    stops: "Tools of a section the company turned off.",
    shown:
      "“[Section] is turned off for this company.” A batch can also name the blocked row. If the lookup failed: “Avalon Flow couldn't check this company's sections. Nothing was done.”",
  },
  "tool.triage": {
    name: "Issue triage turn",
    stops: "Any tool but the repo read and one comment in an issue triage turn.",
    shown: `${ISSUE_ONLY} A different refusal is used when the turn has no bound issue, or when it tries to delegate triage instead of commenting.`,
  },
  "tool.no_turn": {
    name: "No asking turn",
    stops: "Tool calls with no running turn behind them.",
    shown: "The agent received a refusal from the gate that stopped the call.",
  },
  "tool.worker": {
    name: "Not part of this work",
    stops: "Tools a delegated task wasn't given.",
    shown: "That tool isn't part of this work.",
  },
  "cap.daily_task": {
    name: "Daily task limit",
    stops: "New delegated tasks once today's limit is reached.",
    shown:
      // oxlint-disable-next-line t3code/kin-failure-words -- not this screen's failure: the host's own line, quoted
      "Today's limit for delegated tasks is reached, so no task starts until it resets at midnight; don't try again. Tell the owner, who can also raise it in Settings.",
  },
  role: {
    name: "Owner permission needed",
    stops: "A request a person's role doesn't allow.",
    shown:
      "“Only the owner or a co-owner can do that.” For an owner-only action, a co-owner sees “Only the owner can do that.”",
  },
  "hold.quiet": {
    name: "Quiet hours",
    stops: "A notice to someone in their quiet hours; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is in quiet hours until [time] their time ([date]).",
  },
  "hold.off": {
    name: "Off work",
    stops: "A notice to someone who is off; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is off until [time] their time ([date]).",
  },
  "hold.away": {
    name: "Away",
    stops: "A notice to someone who is away; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is away until [time] their time ([date]).",
  },
  "tool.hidden": {
    name: "Tool not available here",
    stops: "Calling a tool not visible in this session.",
    shown: "Tool '[tool]' not found",
  },
  "hold.scheduled": {
    name: "Held until later",
    stops: "Posting a notice before the time it was set to arrive.",
    shown: null,
  },
  "hold.check_in": {
    name: "Held for check-in",
    stops: "Delivering a line before the next check-in.",
    shown:
      "Left for [person]'s next check-in with you ([check-in], [time] on the company's clock), which Avalon Flow gives it to tell once; if none tells it by the day after, it is sent as a message. Tell [asker] [person] hears it then.",
  },
  "hold.turn_hours": {
    name: "Turn waits for available hours",
    stops: "Starting an unasked turn while the person it is for is quiet, off or away.",
    shown: null,
  },
  "wake.reach": {
    name: "Restricted contact",
    stops: "Waking an agent this person cannot contact.",
    shown: null,
  },
  "cap.teammate_turns": {
    name: "Teammate's turn limit",
    stops: "Waking a teammate's agent again after their individual 24-hour limit.",
    shown:
      "At most once an hour, the chat says: [Agent] has answered as much as it can for you today and didn't see your last message. Send it again later.",
  },
  "reply.quiet": {
    name: "Quiet turn",
    stops: "Posting reply text from a turn that does not speak in this chat.",
    shown: null,
  },
  "reply.skipped": {
    name: "Turn chose not to reply",
    stops: "Posting reply text after the agent chose to skip its reply.",
    shown: null,
  },
  "level.post": {
    name: "Chat doesn't allow that write",
    stops: "Posting without an eligible turn or the required chat level.",
    shown: "You can't post in this chat. Nothing was sent.",
  },
  "level.private_destination": {
    name: "Private turn, shared destination",
    stops: "Posting words from a private turn into a chat other people read.",
    shown: "Other people are in that chat, so nothing was sent there. Avalon Flow told the owner.",
  },
  "level.audience_moved": {
    name: "The chat audience changed",
    stops: "Posting after someone joined the chat.",
    shown: "Someone else joined this chat while you were working, so nothing was sent.",
  },
  "level.shared_destination": {
    name: "Shared turn, different destination",
    stops: "Posting outside the shared chat that asked.",
    shown:
      "In a chat with other people you post only in the chat you were asked in. Nothing was sent.",
  },
  "level.shared_read": {
    name: "Shared turn, different chat",
    stops: "Reading a different chat from the shared chat that asked.",
    shown: "In a chat with other people you read only the chat you were asked in.",
  },
  "level.private_read": {
    name: "A reader can't see that chat",
    stops: "Reading a chat someone behind the turn can't see.",
    shown: "You read only chats everyone you are working for here is in.",
  },
  "level.outside_ask": {
    name: "Outside information in an ask",
    stops: "Asking in another chat after reading outside information.",
    shown: "An ask can't carry information from outside the company.",
  },
  "level.unreadable": {
    name: "The recipient can't read that",
    stops: "Posting facts the recipient isn't allowed to read.",
    shown:
      "Nothing was sent: [reason]. Send it again without that, or ask the owner to share it with them.",
  },
  "floor.not_granted": {
    name: "No floor grant",
    stops: "Posting without an available grant to speak.",
    shown: "The floor is not granted.",
  },
  "floor.notice_limit": {
    name: "Hourly notice limit",
    stops: "Posting another unowed notice after the hour's limit.",
    shown: "Agent notice limit reached.",
  },
  "memory.claim": {
    name: "Saved as a claim",
    stops: "Treating what someone said in a shared chat as an established fact.",
    shown: null,
  },
  "memory.claims_only": {
    name: "Shared chats save claims",
    stops: "Saving a non-claim item or superseding memory in a shared chat.",
    shown:
      "From a chat other people read, save what someone said as a claim (kind claim), with create, update or invalidate.",
  },
  "memory.secret": {
    name: "Can't save a secret",
    stops: "Saving a password, key or token in memory.",
    shown:
      "That holds an actual password, key or token, which is never saved. Save where it is kept instead.",
  },
  "memory.private": {
    name: "Can't save this from a shared chat",
    stops: "Saving memory that may be private or conflict with what already exists.",
    shown:
      "That can't be saved from this chat: it may be for the owner alone, or clash with something already saved. Leave it, or save a different claim under a new id.",
  },
  "memory.limit": {
    name: "Daily shared memory limit",
    stops: "Saving more than the daily allowance from one person's messages.",
    shown: "That is as much as can be saved from one person's messages today, so it was not saved.",
  },
  "cap.mail_rule": {
    name: "Monthly mail rule limit",
    stops: "Starting a mail rule after its monthly run allowance is used up.",
    shown:
      "Once per month: [Match]: this mail rule on [mailbox] reached its limit of [runs] and is held until [date]. Matched mail stays in the rule’s history in Settings → Connections.",
  },
  "mail.rule_paused": {
    name: "Mail rule not running",
    stops: "Starting a mail rule that is paused or no longer allowed to run.",
    shown: null,
  },
  "cap.daily": {
    name: "Daily limit",
    stops: "New turns once today's limit is used up; they wait for the reset.",
    shown: "[Agent] will pick this up at [time]: today's limit is used up.",
  },
  "cap.daily_teammates": {
    name: "Teammates' daily limit",
    stops: "Teammates' requests once their share of today's limit is used up.",
    shown: "[Agent] will pick this up at [time]: today's limit for teammates' requests is used up.",
  },
};

/** A rule's words; one the table doesn't know shows its raw id. */
export function kinBlockRule(rule: string): KinBlockRule {
  const known = Object.hasOwn(KIN_BLOCK_RULES, rule) ? KIN_BLOCK_RULES[rule] : undefined;
  return known ?? { name: rule, stops: "A rule this app doesn't know yet.", shown: null };
}

const PLACES: Readonly<Record<string, string>> = {
  owner: "the owner's own chat",
  shared: "a shared chat",
  delegated: "a delegated task",
  bills: "a bills turn",
  review: "a review turn",
  triage: "an issue triage turn",
  teammate: "a teammate's request",
  chat: "a chat",
  member: "a teammate's app",
  co_owner: "a co-owner's app",
  unknown: "an unknown place",
};

/** Where it happened, in words; an unknown kind shows as stored. */
export function kinBlockPlace(place: string): string {
  return (Object.hasOwn(PLACES, place) ? PLACES[place] : undefined) ?? place;
}

const ATTEMPTS: Readonly<Record<string, string>> = {
  turn: "a turn",
  notice: "a notice",
  relay: "a relayed message",
  unknown_tool: "an unknown tool",
  other_tool: "another built-in tool",
  shell: "a shell command",
  file_change: "a file change",
  file_read: "a file read",
  permission: "extra permissions",
  reply: "a reply",
  chat_write: "a chat write",
  chat_read: "a chat read",
  memory_write: "a memory write",
  mail_rule: "a mail rule",
};

/** What was tried: a tool or request name as stored, or a few words for the host's own kinds. */
export function kinBlockAttempt(attempted: string): string {
  return (Object.hasOwn(ATTEMPTS, attempted) ? ATTEMPTS[attempted] : undefined) ?? attempted;
}

const kinBlockTimes = (count: number) => (count === 1 ? "once" : `${count} times`);

/** "shell in a shared chat, 3 times". */
export function kinBlockGroupLine(group: Pick<KinBlockGroup, "attempted" | "place" | "count">) {
  return `${kinBlockAttempt(group.attempted)} in ${kinBlockPlace(group.place)}, ${kinBlockTimes(group.count)}`;
}

export const kinBlocksTotal = (groups: ReadonlyArray<Pick<KinBlockGroup, "count">>) =>
  groups.reduce((sum, group) => sum + group.count, 0);

/** The turn of the chat's latest agent message, which the inline hint sits under. */
export function kinLatestAgentTurn(
  messages: ReadonlyArray<Pick<KinMessage, "author" | "sourceWakeupId">>,
): KinWakeupId | null {
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message?.author._tag === "agent") return message.sourceWakeupId ?? null;
  }
  return null;
}

export const kinTurnBlockCount = (
  blocks: ReadonlyArray<Pick<KinBlock, "wakeupId">>,
  turn: string,
) => blocks.filter((block) => block.wakeupId === turn).length;

export const kinTurnBlocksHint = (count: number) =>
  count === 1 ? "1 thing was blocked in this reply" : `${count} things were blocked in this reply`;

export const KIN_BLOCK_DAYS = [1, 3, 7] as const;
export type KinBlockDays = (typeof KIN_BLOCK_DAYS)[number];

export const KIN_DEVELOPER_COPY = {
  title: "Developer",
  setting: "Developer mode",
  settingDetail:
    "On this device only: a marker in a corner counts what Avalon Flow's rules blocked, and opens a panel with each block.",
  turnOn: "Turn on developer mode",
  turnOff: "Turn off developer mode",
  marker: (count: number) =>
    count === 1 ? "1 block in the last 24 hours" : `${count} blocks in the last 24 hours`,
  hide: "Hide until reload",
  moveCorner: "Move to the next corner",
  top: "Top blocks",
  thisChat: "This chat",
  days: (days: number) => (days === 1 ? "1 day" : `${days} days`),
  daysLabel: "How far back",
  noBlocks: "Nothing was blocked in this time.",
  noChatBlocks: "Nothing was blocked in this chat's turns in the last 7 days.",
  noTurnBlocks: "Nothing was blocked in this reply.",
  noChatOpen: "Open a chat to see the blocks of its turns.",
  thisTurn: "This reply",
  allTurns: "Whole chat",
  failed: "Couldn't read the block records.",
  retry: KIN_RETRY,
  more: "Show more",
  shown: "What they were told",
  silent: "No refusal or delay notice to quote.",
  turn: "Turn",
  keeps:
    "Records are kept seven days and hold no message text: only the rule, what was tried, where, and who.",
  chatMatch: "A block counts here when its turn was asked in this chat or replied in it.",
} as const;

/** The developer panel's reads, for the owner and co-owners alone (the host checks too). */
export function makeKinBlocks<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const top = createKinRpcCommand(runtime, { label: "kin:blocks:top", tag: "kin.blocks.top" });
  const readTop = guardedRead(top);
  const recent = createKinRpcCommand(runtime, {
    label: "kin:blocks:recent",
    tag: "kin.blocks.recent",
  });
  const readRecent = guardedRead(recent);
  return {
    /** Its `permissionAtom` is whether this person may turn developer mode on at all. */
    blocksTopRead: top,
    blocksTop: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:top",
      execute: Effect.fn("KinClient.blocksTop")(function* (input: KinBlocksTopInput) {
        return yield* readTop(input);
      }),
      staleTimeMs: 60_000,
    }),
    /** The first page; `blocksRecentRead` reads each page after it. */
    blocksRecent: createKinQueryAtomFamily(runtime, {
      label: "kin:blocks:recent",
      execute: Effect.fn("KinClient.blocksRecent")(function* (input: KinBlocksRecentInput) {
        return yield* readRecent(input);
      }),
      staleTimeMs: 60_000,
    }),
    blocksRecentRead: recent,
  };
}
