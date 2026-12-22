import * as Schema from "effect/Schema";

import {
  AvalonTrimmedText,
  NonNegativeInt,
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonTroubleCause,
  CanonicalUtcTimestamp,
  AvalonEventId,
  AvalonPushPlatform,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";

export const AVALON_WHY_PAGE_SIZE = 50;
export const AvalonWhyId = TrimmedNonEmptyString.pipe(Schema.brand("AvalonWhyId"));
export const AvalonWhyKind = Schema.Literals([
  "turn",
  "event",
  "message",
  "trigger",
  "offline",
  "delivery",
  "mail_rule",
  "push",
  "held_post",
  "handoff",
  "ask",
  "connection_ask",
  "profile_change",
]);
export const AvalonWhyCode = Schema.Union([
  AvalonTroubleCause,
  Schema.Literals([
    "failed",
    "timed_out",
    "aborted",
    "stopped",
    "paused",
    "agent_paused",
    "queued",
    "working",
    "waiting",
    "retrying",
    "turn_retried",
    "budget",
    "scheduled_limit",
    "schedule_paused",
    "slow",
    "skipped_reply",
    "no_reply",
    "no_turn",
    "reach_restricted",
    "person_turn_limit",
    "agent_retired",
    "expired",
    "section_off",
    "record_set_aside",
    "nothing_new",
    "folded",
    "past_its_day",
    "overlap",
    "awaiting_confirmation",
    "no_agent",
    "not_due",
    "no_chat",
    "no_longer_armed",
    "invalid_data",
    "gave_up",
    "trigger_skipped",
    "retried",
    "offline_old",
    "offline_limit",
    "offline_time",
    "offline_hours",
    "delivery_fallback",
    "mail_rule_held",
    "mail_rule_limit",
    "mail_sender_unverified",
    "mail_rule_nothing",
    "push_sent",
    "watching_chat",
    "no_longer_reads",
    "muted",
    "quiet_hours",
    "off_hours",
    "away",
    "card_silent",
    "ring_rationed",
    "not_configured",
    "no_device",
    "token_dead",
    "gateway_rate_limited",
    "gateway_error",
    "badge_unsupported",
    "quiet_unsupported",
    "badge_unchanged",
    "card_waits_for_turn",
    "covered_by_message",
    "badge_update",
    "post_held",
    "route_approval",
    "awaiting_answer",
    "next_check_in",
    "allowance",
    "no_allowance_limit",
    "hidden_model",
    "plan_weekly",
    "plan_monthly",
    "migration_applied",
    "memory_configured",
    "health_unconfigured",
    "guard_ready",
    "guard_unavailable",
    "background_error_count",
    "mail_sender_checks_unreadable",
  ]),
]);
export type AvalonWhyCode = typeof AvalonWhyCode.Type;
/** Codes for a message that started no turn; across the company one comes as its expired event. */
export const AVALON_WHY_NO_TURN_CODES = [
  "no_turn",
  "reach_restricted",
  "person_turn_limit",
  "agent_retired",
  "expired",
] as const satisfies ReadonlyArray<AvalonWhyCode>;
export const AvalonWhyCursor = Schema.Struct({
  at: NonNegativeInt,
  kind: AvalonWhyKind,
  id: AvalonWhyId,
});
export const AvalonWhySubject = Schema.Literals([
  "reminder",
  "deferral",
  "routine",
  "scheduled_task",
  "check_in",
  "scheduled",
  "message",
  "card_tap",
  "mail_rule",
]);
export const AvalonWhyPushOutcome = Schema.Literals([
  "sent",
  "quiet",
  "badge",
  "suppressed",
  "dropped",
  "skipped",
  "failed",
]);
export type AvalonWhyPushOutcome = typeof AvalonWhyPushOutcome.Type;
export const AvalonWhyHttpStatus = Schema.Int.check(
  Schema.isBetween({ minimum: 100, maximum: 599 }),
);
export const AvalonWhyEntry = Schema.Struct({
  kind: AvalonWhyKind,
  id: AvalonWhyId,
  code: AvalonWhyCode,
  subject: Schema.NullOr(AvalonWhySubject),
  platform: Schema.NullOr(AvalonPushPlatform),
  pushOutcome: Schema.NullOr(AvalonWhyPushOutcome),
  httpStatus: Schema.NullOr(AvalonWhyHttpStatus),
  at: CanonicalUtcTimestamp,
  until: Schema.NullOr(CanonicalUtcTimestamp),
  chatId: Schema.NullOr(AvalonChatId),
  messageId: Schema.NullOr(AvalonMessageId),
  eventId: Schema.NullOr(AvalonEventId),
  wakeupId: Schema.NullOr(AvalonWakeupId),
  agentId: Schema.NullOr(AvalonAgentId),
  agentName: Schema.NullOr(AvalonTrimmedText),
  targetAgentId: Schema.NullOr(AvalonAgentId),
  targetAgentName: Schema.NullOr(AvalonTrimmedText),
  personId: Schema.NullOr(AvalonPersonId),
  personName: Schema.NullOr(AvalonTrimmedText),
  attempts: Schema.NullOr(NonNegativeInt),
  startedAt: Schema.NullOr(CanonicalUtcTimestamp),
  endedAt: Schema.NullOr(CanonicalUtcTimestamp),
});
export type AvalonWhyEntry = typeof AvalonWhyEntry.Type;
export const AvalonWhyPage = Schema.Struct({
  entries: Schema.Array(AvalonWhyEntry).check(Schema.isMaxLength(AVALON_WHY_PAGE_SIZE)),
  next: Schema.NullOr(AvalonWhyCursor),
});
const Filter = {
  orgId: AvalonOrgId,
  chatId: Schema.optionalKey(AvalonChatId),
  before: Schema.optionalKey(AvalonWhyCursor),
};
export const AvalonWhyTurnsInput = Schema.Struct({
  ...Filter,
  messageId: Schema.optionalKey(AvalonMessageId),
  wakeupId: Schema.optionalKey(AvalonWakeupId),
  // Only messages that started no turn, so busy turns don't push them past a page.
  noTurn: Schema.optionalKey(Schema.Boolean),
});
export type AvalonWhyTurnsInput = typeof AvalonWhyTurnsInput.Type;
export const AvalonWhyTriggersInput = Schema.Struct(Filter);
export type AvalonWhyTriggersInput = typeof AvalonWhyTriggersInput.Type;
export const AvalonWhyPushInput = Schema.Struct({
  ...Filter,
  personId: Schema.optionalKey(AvalonPersonId),
});
export type AvalonWhyPushInput = typeof AvalonWhyPushInput.Type;
export const AvalonWhyHeldInput = Schema.Struct(Filter);
export type AvalonWhyHeldInput = typeof AvalonWhyHeldInput.Type;
