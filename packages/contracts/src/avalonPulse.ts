import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonAgentId, AvalonChatError, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { CanonicalUtcTimestamp, AvalonMemoryItemId } from "./avalonLead.ts";
import { AvalonDay } from "./avalonMoney.ts";
import { AvalonRecordId, AvalonRecordKey } from "./avalonWork.ts";

/**
 * The pulse: what needs attention, computed by Avalon from its own rows as facts. Code states each
 * fact and its consequence; the agent woken by it decides what, if anything, to do.
 */

/** The senses the promises feature adds: a contract's notice day (`notice_due`). */
const AVALON_PROMISE_SENSES = ["notice_due"] as const;
const AVALON_PULSE_SENSES = [
  "task_late",
  "task_due_soon",
  "task_stalled",
  "waiting_long",
  "theirs_late",
  "to_confirm",
  "invoice_overdue",
  "quote_unanswered",
  "retainer_due",
  "renewal_due",
  "budget_over",
  "budget_near",
  // Workers are gone; facts already stored still decode.
  "worker_failed",
  "task_stuck",
  "work_held",
  "client_quiet",
  "client_cold",
  "client_waiting_on_us",
  "goal_behind",
  "pr_open_long",
  "pr_failing",
  "pr_review_waiting",
  "pr_ready",
  "milestone_late",
  "milestone_at_risk",
  "project_no_plan",
  "project_quiet",
  "spec_changed",
  "meeting_passed",
  "meeting_soon",
  "holder_removed",
  "statement_missing",
  "bank_alerts_unreadable",
  "bank_sender_waiting",
  "deal_no_next_step",
  "deal_quiet",
  "deal_date_passed",
  "number_off",
  "number_stale",
  "entry_late",
  "entry_check",
  "sense_overflow",
  ...AVALON_PROMISE_SENSES,
  "payment_seen",
  "repaid_seen",
  "mail_gap",
  "mail_sender_checks",
  "bill_due",
  "bill_paid_seen",
  "bill_mail_skipped",
] as const;
/**
 * Senses newer than the first phones: a screen read sends them only to a client that lists them
 * in `acceptSenses`, so an older client never meets a sense it can't decode.
 */
export const AVALON_PULSE_LATER_SENSES = [
  "holder_removed",
  "statement_missing",
  "bank_alerts_unreadable",
  "bank_sender_waiting",
  "deal_no_next_step",
  "deal_quiet",
  "deal_date_passed",
  "number_off",
  "number_stale",
  "entry_late",
  "entry_check",
  "sense_overflow",
  ...AVALON_PROMISE_SENSES,
  "payment_seen",
  "repaid_seen",
  "mail_gap",
  "mail_sender_checks",
  "bill_due",
  "bill_paid_seen",
  "bill_mail_skipped",
] as const;
export const AvalonPulseSense = Schema.Literals(AVALON_PULSE_SENSES);
export type AvalonPulseSense = typeof AvalonPulseSense.Type;

/**
 * Work facts are about tasks; money facts are the owner's alone; system facts are about Avalon;
 * goal facts are about the company's goals (a money goal's are sensitive); code facts, open PRs.
 */
export const AvalonPulseFamily = Schema.Literals(["work", "money", "system", "goals", "code"]);
export type AvalonPulseFamily = typeof AvalonPulseFamily.Type;

/** `now` wakes the actor once; `sweep` waits for a check-in or a read; `brief` only in briefs. */
export const AvalonPulseWake = Schema.Literals(["now", "sweep", "brief"]);
export type AvalonPulseWake = typeof AvalonPulseWake.Type;

/** Who should act: an agent, a person, any one of several people, or the owner. */
export const AvalonPulseActor = Schema.Union([
  Schema.TaggedStruct("agent", { agentId: AvalonAgentId }),
  Schema.TaggedStruct("person", { personId: AvalonPersonId }),
  Schema.TaggedStruct("people", { personIds: Schema.Array(AvalonPersonId) }),
  Schema.TaggedStruct("owner", {}),
]);
export type AvalonPulseActor = typeof AvalonPulseActor.Type;

export const AvalonPulseHandled = Schema.Struct({
  by: Schema.Union([
    Schema.TaggedStruct("agent", { agentId: AvalonAgentId }),
    Schema.TaggedStruct("person", { personId: AvalonPersonId }),
  ]),
  at: CanonicalUtcTimestamp,
  /**
   * Hidden until then; null is "not a problem": for good on this episode, but an invoice still
   * owed only until its next chase is due.
   */
  until: Schema.NullOr(CanonicalUtcTimestamp),
  note: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
});
export type AvalonPulseHandled = typeof AvalonPulseHandled.Type;

/**
 * A record set aside: nothing about it is told or asked until `until` (null: until someone lifts it). A teammate's own (`mine`) hides it for them.
 */
const AsideRecord = Schema.Union([
  AvalonRecordKey,
  // A record in a Space, by its id: `tasks:4`.
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]*:[1-9]\d*$/), Schema.isMaxLength(120)),
]);

export const AvalonPulseAside = Schema.Struct({
  record: Schema.Struct({
    key: AsideRecord,
    title: Schema.String.check(Schema.isMaxLength(280)),
  }),
  until: Schema.NullOr(CanonicalUtcTimestamp),
  by: AvalonPulseHandled.fields.by,
  /** The person whose word it was, when an agent set it. */
  onWordOf: Schema.NullOr(AvalonPersonId),
  /** Only this reader's own view (a teammate's), not the company's. */
  mine: Schema.Boolean,
  at: CanonicalUtcTimestamp,
  note: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
  /** Whether this reader may lift it. */
  liftable: Schema.Boolean,
  canResumeTeam: Schema.optional(Schema.Literal(true)),
  /** This reader set it, or it was set on this reader's word. */
  byYou: Schema.Boolean,
  yourWord: Schema.Boolean,
});
export type AvalonPulseAside = typeof AvalonPulseAside.Type;

export const AvalonPulseThresholdSource = Schema.Union([
  Schema.TaggedStruct("default", {}),
  Schema.TaggedStruct("playbook", { key: Schema.String, title: Schema.String }),
]);
export type AvalonPulseThresholdSource = typeof AvalonPulseThresholdSource.Type;

export const AvalonPulseFact = Schema.Struct({
  sense: AvalonPulseSense,
  family: AvalonPulseFamily,
  /** Sense, subject and episode: a moved due date is a new key, so a new fact. */
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  subject: Schema.Struct({
    // Bank and overflow subjects come only with later senses.
    kind: Schema.Literals([
      "record",
      "worker",
      "task",
      "budget",
      "agent",
      "pull_request",
      "bank",
      "overflow",
      "mailbox",
    ]),
    /** A record's key (INV-4), a task's thread, an agent id, a budget id, or owner/name#12 (PR). */
    key: TrimmedNonEmptyString,
    title: Schema.String.check(Schema.isMaxLength(280)),
    recordId: Schema.optional(AvalonRecordId),
    /** A record's issued number (INV/26-27/004), once it has one. */
    number: Schema.optional(TrimmedNonEmptyString),
  }),
  scope: Schema.Struct({
    projectKey: Schema.optional(Schema.String),
    projectTitle: Schema.optional(Schema.String),
    clientKey: Schema.optional(Schema.String),
    clientTitle: Schema.optional(Schema.String),
    billTo: Schema.optional(Schema.String),
  }),
  /** When it became true. */
  since: CanonicalUtcTimestamp,
  measure: Schema.optional(
    Schema.Struct({
      value: Schema.Finite,
      unit: Schema.Literals(["hours", "days", "percent", "count"]),
      threshold: Schema.Finite,
      /** Where the threshold came from: the code default, or the playbook doc that sets it. */
      from: AvalonPulseThresholdSource,
    }),
  ),
  /** Built by code from stored fields, such as "₹1,77,000 owed, 10 days past due". */
  consequence: Schema.String.check(Schema.isMaxLength(500)),
  actor: AvalonPulseActor,
  sensitive: Schema.Boolean,
  wake: AvalonPulseWake,
  handled: Schema.NullOr(AvalonPulseHandled),
  /** A renewal's stage: mentioned ahead (`heads_up`), or inside the days to draft it (`draft`). */
  stage: Schema.optional(Schema.Literals(["heads_up", "draft"])),
  /** Set aside with its record, client or project; `handled` then says so for older clients. */
  aside: Schema.optional(AvalonPulseAside),
});
export type AvalonPulseFact = typeof AvalonPulseFact.Type;

/** A filter on facts; empty is the whole company. */
export const AvalonPulseScope = Schema.Struct({
  family: Schema.optional(AvalonPulseFamily),
});
export type AvalonPulseScope = typeof AvalonPulseScope.Type;

export const AvalonPulseRead = Schema.Struct({
  asOf: CanonicalUtcTimestamp,
  /** Facts matching, before the cap. */
  total: NonNegativeInt,
  facts: Schema.Array(AvalonPulseFact),
  /** With `includeHandled`: what this reader sees set aside, one per record, facts or none. */
  setAside: Schema.optional(Schema.Array(AvalonPulseAside)),
});
export type AvalonPulseRead = typeof AvalonPulseRead.Type;

export const AvalonPulseHandleAction = Schema.Literals([
  "got_it",
  "not_a_problem",
  "undo",
  /** Its record set aside (`AvalonPulseAside`): until `until`, else until lifted. */
  "set_aside",
]);
export type AvalonPulseHandleAction = typeof AvalonPulseHandleAction.Type;

export const AvalonPulseHandleInput = Schema.Struct({
  orgId: AvalonOrgId,
  factKey: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  action: AvalonPulseHandleAction,
  /** Undo only the handling the screen showed, not a newer answer or one underneath a snooze. */
  undoHandled: Schema.optional(AvalonPulseHandled),
  /** For `got_it`: hidden until the start of this day in the owner's time zone; default 3 days. */
  until: Schema.optional(AvalonDay),
});
export type AvalonPulseHandleInput = typeof AvalonPulseHandleInput.Type;

// Check-ins: the times an agent looks over the pulse, set in Avalon Settings or in chat.

/** "09:30", in the owner's time zone. */
const AvalonClockTime = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));
/** 0 is Sunday. */
const AvalonWeekdays = Schema.Array(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(6)),
).check(Schema.isMinLength(1), Schema.isMaxLength(7));

/** The morning and weekly briefs: on the weekly brief's day, the first one sent covers the other. */
export const AvalonCoveringBrief = Schema.Literals(["morning", "weekly"]);
export type AvalonCoveringBrief = typeof AvalonCoveringBrief.Type;

/** The pipeline's three lines on Monday's page. */
export const AvalonCheckInNumbers = Schema.Literals(["pipeline"]);
export type AvalonCheckInNumbers = typeof AvalonCheckInNumbers.Type;

export const AvalonCheckIn = Schema.Struct({
  scheduleId: AvalonMemoryItemId,
  title: Schema.String,
  /** What it is for, the owner's words. */
  what: Schema.String,
  agentId: AvalonAgentId,
  agentName: Schema.String,
  at: AvalonClockTime,
  days: AvalonWeekdays,
  /** Fires somewhere around `at`, not on the minute. */
  around: Schema.optional(Schema.Boolean),
  on: Schema.Boolean,
  /** A Run now that hasn't started yet. */
  runNowPending: Schema.Boolean,
  /** Not sent today, the company's day, because this brief came instead. */
  coveredToday: Schema.optional(AvalonCoveringBrief),
  /** Why this check-in is held off until turned on (e.g., set after reading outside text). */
  pauseNote: Schema.optional(Schema.String),
  /**
   * Avalon's own counts added to its page; only the weekly brief has it, empty when none is on.
   * Absent from older hosts and on every other check-in.
   */
  numbers: Schema.optional(Schema.Array(AvalonCheckInNumbers)),
});
export type AvalonCheckIn = typeof AvalonCheckIn.Type;

export const AvalonCheckInsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCheckInsInput = typeof AvalonCheckInsInput.Type;
export const AvalonCheckInsResult = Schema.Struct({
  /** The owner's time zone, which `at` is in. */
  zone: Schema.String,
  checkIns: Schema.Array(AvalonCheckIn),
  /** Who can run a new one. */
  agents: Schema.Array(Schema.Struct({ agentId: AvalonAgentId, name: Schema.String })),
});
export type AvalonCheckInsResult = typeof AvalonCheckInsResult.Type;

/** Adds a check-in, or with `scheduleId` changes one's time, days or words. */
export const AvalonCheckInSaveInput = Schema.Struct({
  orgId: AvalonOrgId,
  scheduleId: Schema.optional(AvalonMemoryItemId),
  agentId: AvalonAgentId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  what: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  at: AvalonClockTime,
  days: AvalonWeekdays,
});
export type AvalonCheckInSaveInput = typeof AvalonCheckInSaveInput.Type;

export const AvalonCheckInActInput = Schema.Struct({
  orgId: AvalonOrgId,
  scheduleId: AvalonMemoryItemId,
  /** `numbers_on` and `numbers_off` are the weekly brief's pipeline lines. */
  action: Schema.Literals([
    "run_now",
    "turn_off",
    "turn_on",
    "remove",
    "numbers_on",
    "numbers_off",
  ]),
});
export type AvalonCheckInActInput = typeof AvalonCheckInActInput.Type;

// Briefs: the seeded check-ins a person receives, as they set them for themselves in Settings.

export const AvalonBriefKind = Schema.Literals(["morning", "afternoon", "evening"]);
export type AvalonBriefKind = typeof AvalonBriefKind.Type;

export const AvalonBrief = Schema.Struct({
  kind: AvalonBriefKind,
  at: AvalonClockTime,
  days: AvalonWeekdays,
  /** Fires somewhere around `at`, not on the minute. */
  around: Schema.Boolean,
  on: Schema.Boolean,
  /** Not sent today, the company's day, because this brief came instead. */
  coveredToday: Schema.optional(AvalonCoveringBrief),
  /** A morning page Avalon writes for this person itself, in their own time zone; no agent's brief. */
  page: Schema.optional(Schema.Boolean),
});
export type AvalonBrief = typeof AvalonBrief.Type;

export const AvalonBriefsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonBriefsInput = typeof AvalonBriefsInput.Type;
export const AvalonBriefsResult = Schema.Struct({
  /** The company time zone check-ins keep, which `at` is in; a morning page's own person's zone. */
  zone: Schema.String,
  /** Only the briefs this person receives; none for someone who receives none. */
  briefs: Schema.Array(AvalonBrief),
});
export type AvalonBriefsResult = typeof AvalonBriefsResult.Type;

/** Changes one of the caller's own briefs: its time and days, and whether it comes. */
export const AvalonBriefSaveInput = Schema.Struct({
  orgId: AvalonOrgId,
  kind: AvalonBriefKind,
  at: AvalonClockTime,
  days: AvalonWeekdays,
  on: Schema.Boolean,
  /** What the person changed: only these are taken. An older client sends none: all of it is. */
  changed: Schema.optional(Schema.Array(Schema.Literals(["at", "days", "on"]))),
});
export type AvalonBriefSaveInput = typeof AvalonBriefSaveInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonPulseRpcs = [
  Rpc.make("avalon.pulse.handle", {
    payload: AvalonPulseHandleInput,
    success: AvalonPulseFact,
    error,
  }),
  Rpc.make("avalon.checkIns.list", {
    payload: AvalonCheckInsInput,
    success: AvalonCheckInsResult,
    error,
  }),
  Rpc.make("avalon.checkIns.save", {
    payload: AvalonCheckInSaveInput,
    success: AvalonCheckInsResult,
    error,
  }),
  Rpc.make("avalon.checkIns.act", {
    payload: AvalonCheckInActInput,
    success: AvalonCheckInsResult,
    error,
  }),
  Rpc.make("avalon.briefs.list", {
    payload: AvalonBriefsInput,
    success: AvalonBriefsResult,
    error,
  }),
  Rpc.make("avalon.briefs.save", {
    payload: AvalonBriefSaveInput,
    success: AvalonBriefsResult,
    error,
  }),
] as const;

export const AVALON_PULSE_RPC_SCOPES = {
  "avalon.pulse.handle": AuthAvalonChatScope,
  "avalon.checkIns.list": AuthAvalonChatScope,
  "avalon.checkIns.save": AuthAvalonChatScope,
  "avalon.checkIns.act": AuthAvalonChatScope,
  "avalon.briefs.list": AuthAvalonChatScope,
  "avalon.briefs.save": AuthAvalonChatScope,
} as const;
