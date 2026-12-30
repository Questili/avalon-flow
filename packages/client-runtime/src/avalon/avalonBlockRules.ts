import type { AvalonBlockRuleId } from "@t3tools/contracts/avalonBlocks";

export interface AvalonBlockRule {
  /** A few words for the rule. */
  readonly name: string;
  /** What it stops, in plain words. */
  readonly stops: string;
}

/**
 * Every rule the host records a block for (`apps/server/src/avalon/blocks`).
 */
export const AVALON_BLOCK_RULES: Readonly<Record<AvalonBlockRuleId, AvalonBlockRule>> &
  Readonly<Record<string, AvalonBlockRule>> = {
  "session.none": {
    name: "No owner's turn",
    stops: "Shell and file tools in a session no owner's turn backs.",
  },
  "session.approved": {
    name: "Approved draft only",
    stops: "Shell, file edits, web fetch and sub-agents while a turn makes an approved draft.",
  },
  "session.aborted": {
    name: "Someone joined",
    stops: "The rest of a turn after another person joined the chat.",
  },
  "session.shared": {
    name: "Shared chat",
    stops: "The shell in a chat other people can read.",
  },
  "session.answer": {
    name: "Answer from outside",
    stops: "Coding tools in a turn that carries a question answer from outside the owner's chat.",
  },
  "session.outside": {
    name: "Read outside content",
    stops: "The shell after a turn read a web page, mail or another outside text.",
  },
  "session.bills": {
    name: "Bills turn",
    stops: "Anything but reading and cutting bills in a bills turn.",
  },
  "session.triage": {
    name: "Issue triage turn",
    stops: "Anything but reading the repo and one comment in an issue triage turn.",
  },
  "session.review": {
    name: "Review turn",
    stops: "Anything but the diff and one review in a pull request review turn.",
  },
  "session.other": {
    name: "Other session refusal",
    stops: "A provider tool was denied for a reason this record cannot identify.",
  },
  "tool.other_machine": {
    name: "Another machine",
    stops: "Sending work to another machine.",
  },
  "tool.review": {
    name: "Review turn",
    stops: "Any tool but the diff and one review in a pull request review turn.",
  },
  "tool.bills": {
    name: "Bills turn",
    stops: "Any tool but bill_read and bill_cut in a bills turn.",
  },
  "tool.approved": {
    name: "Approved draft only",
    stops: "Any other tool while a turn makes an approved draft.",
  },
  "tool.shared": {
    name: "Shared chat",
    stops: "Tools that need a chat only owners read.",
  },
  "tool.private_repo": {
    name: "Read a private repo",
    stops: "Anything but answering here after a turn read a repo for this chat.",
  },
  "tool.outside": {
    name: "Read a connected service",
    stops: "Writes and sends after a turn read text from a connected service.",
  },
  "tool.private": {
    name: "Someone's own mailbox",
    stops: "Saving or sharing what came from a person's own mailbox.",
  },
  "tool.helper_model": {
    name: "Helper model",
    stops: "Starting a delegated task on a model agents may not use.",
  },
  "tool.section": {
    name: "Section off",
    stops: "Tools of a section the company turned off.",
  },
  "tool.triage": {
    name: "Issue triage turn",
    stops: "Any tool but the repo read and one comment in an issue triage turn.",
  },
  "tool.no_turn": {
    name: "No asking turn",
    stops: "Tool calls with no running turn behind them.",
  },
  "tool.worker": {
    name: "Not part of this work",
    stops: "Tools a delegated task wasn't given.",
  },
  "tool.outside_work": {
    name: "Outside the company's work",
    stops:
      "An agent or its task reaching past its own work: a thread that isn't its own or a task it started (such as a person's own coding thread), moving work elsewhere, changing projects or settings that run later, or using a person's browser profile.",
  },
  "cap.daily_task": {
    name: "Daily task limit",
    stops: "New delegated tasks once today's limit is reached.",
  },
  role: {
    name: "Owner permission needed",
    stops: "A request a person's role doesn't allow.",
  },
  "hold.quiet": {
    name: "Quiet hours",
    stops: "A notice to someone in their quiet hours; it waits.",
  },
  "hold.off": {
    name: "Off work",
    stops: "A notice to someone who is off; it waits.",
  },
  "hold.away": {
    name: "Away",
    stops: "A notice to someone who is away; it waits.",
  },
  "tool.hidden": {
    name: "Tool not available here",
    stops: "Calling a tool not visible in this session.",
  },
  "hold.scheduled": {
    name: "Held until later",
    stops: "Posting a notice before the time it was set to arrive.",
  },
  "hold.check_in": {
    name: "Held for check-in",
    stops: "Delivering a line before the next check-in.",
  },
  "hold.turn_hours": {
    name: "Turn waits for available hours",
    stops: "Starting an unasked turn while the person it is for is quiet, off or away.",
  },
  "wake.reach": {
    name: "Restricted contact",
    stops: "Waking an agent this person cannot contact.",
  },
  "cap.teammate_turns": {
    name: "Teammate's turn limit",
    stops: "Waking a teammate's agent again after their individual 24-hour limit.",
  },
  "reply.quiet": {
    name: "Quiet turn",
    stops: "Posting reply text from a turn that does not speak in this chat.",
  },
  "reply.skipped": {
    name: "Turn chose not to reply",
    stops: "Posting reply text after the agent chose to skip its reply.",
  },
  "level.post": {
    name: "Chat doesn't allow that write",
    stops: "Posting without an eligible turn or the required chat level.",
  },
  "level.private_destination": {
    name: "Private turn, shared destination",
    stops: "Posting words from a private turn into a chat other people read.",
  },
  "level.audience_moved": {
    name: "The chat audience changed",
    stops: "Posting after someone joined the chat.",
  },
  "level.shared_destination": {
    name: "Shared turn, different destination",
    stops: "Posting outside the shared chat that asked.",
  },
  "level.shared_read": {
    name: "Shared turn, different chat",
    stops: "Reading a different chat from the shared chat that asked.",
  },
  "level.private_read": {
    name: "A reader can't see that chat",
    stops: "Reading a chat someone behind the turn can't see.",
  },
  "level.outside_ask": {
    name: "Outside information in an ask",
    stops: "Asking in another chat after reading outside information.",
  },
  "level.unreadable": {
    name: "The recipient can't read that",
    stops: "Posting facts the recipient isn't allowed to read.",
  },
  "floor.not_granted": {
    name: "No floor grant",
    stops: "Posting without an available grant to speak.",
  },
  "floor.notice_limit": {
    name: "Hourly notice limit",
    stops: "Posting another unowed notice after the hour's limit.",
  },
  "memory.claim": {
    name: "Saved as a claim",
    stops: "Treating what someone said in a shared chat as an established fact.",
  },
  "memory.claims_only": {
    name: "Shared chats save claims",
    stops: "Saving a non-claim item or superseding memory in a shared chat.",
  },
  "memory.secret": {
    name: "Can't save a secret",
    stops: "Saving a password, key or token in memory.",
  },
  "memory.private": {
    name: "Can't save this from a shared chat",
    stops: "Saving memory that may be private or conflict with what already exists.",
  },
  "memory.limit": {
    name: "Daily shared memory limit",
    stops: "Saving more than the daily allowance from one person's messages.",
  },
  "cap.mail_rule": {
    name: "Monthly mail rule limit",
    stops: "Starting a mail rule after its monthly run allowance is used up.",
  },
  "mail.rule_paused": {
    name: "Mail rule not running",
    stops: "Starting a mail rule that is paused or no longer allowed to run.",
  },
  "cap.daily": {
    name: "Daily limit",
    stops: "New turns once today's limit is used up; they wait for the reset.",
  },
  "cap.daily_teammates": {
    name: "Teammates' daily limit",
    stops: "Teammates' requests once their share of today's limit is used up.",
  },
  "bill.mail_skipped": {
    name: "Bill mail skipped",
    stops: "Reading a queued bill mail that failed checks or could not be opened.",
  },
  "cap.bill_senders": {
    name: "Daily billing-sender card limit",
    stops:
      "Posting more than the daily limit of new billing-sender approval cards; waiting senders carry over.",
  },
};
