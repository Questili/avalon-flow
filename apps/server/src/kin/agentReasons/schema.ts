import * as Schema from "effect/Schema";

import {
  KinTrimmedText,
  NonNegativeInt,
  KinAgentId,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
  KinTroubleCause,
  CanonicalUtcTimestamp,
  KinEventId,
  KinPushPlatform,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";

export const KIN_WHY_PAGE_SIZE = 50;
export const KinWhyId = TrimmedNonEmptyString.pipe(Schema.brand("KinWhyId"));
export const KinWhyKind = Schema.Literals([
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
export const KinWhyCode = Schema.Union([
  KinTroubleCause,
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
export type KinWhyCode = typeof KinWhyCode.Type;
/** Codes for a message that started no turn; across the company one comes as its expired event. */
export const KIN_WHY_NO_TURN_CODES = [
  "no_turn",
  "reach_restricted",
  "person_turn_limit",
  "agent_retired",
  "expired",
] as const satisfies ReadonlyArray<KinWhyCode>;
export const KinWhyCursor = Schema.Struct({
  at: NonNegativeInt,
  kind: KinWhyKind,
  id: KinWhyId,
});
export const KinWhySubject = Schema.Literals([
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
export const KinWhyPushOutcome = Schema.Literals([
  "sent",
  "quiet",
  "badge",
  "suppressed",
  "dropped",
  "skipped",
  "failed",
]);
export type KinWhyPushOutcome = typeof KinWhyPushOutcome.Type;
export const KinWhyHttpStatus = Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 599 }));
export const KinWhyEntry = Schema.Struct({
  kind: KinWhyKind,
  id: KinWhyId,
  code: KinWhyCode,
  subject: Schema.NullOr(KinWhySubject),
  platform: Schema.NullOr(KinPushPlatform),
  pushOutcome: Schema.NullOr(KinWhyPushOutcome),
  httpStatus: Schema.NullOr(KinWhyHttpStatus),
  at: CanonicalUtcTimestamp,
  until: Schema.NullOr(CanonicalUtcTimestamp),
  chatId: Schema.NullOr(KinChatId),
  messageId: Schema.NullOr(KinMessageId),
  eventId: Schema.NullOr(KinEventId),
  wakeupId: Schema.NullOr(KinWakeupId),
  agentId: Schema.NullOr(KinAgentId),
  agentName: Schema.NullOr(KinTrimmedText),
  targetAgentId: Schema.NullOr(KinAgentId),
  targetAgentName: Schema.NullOr(KinTrimmedText),
  personId: Schema.NullOr(KinPersonId),
  personName: Schema.NullOr(KinTrimmedText),
  attempts: Schema.NullOr(NonNegativeInt),
  startedAt: Schema.NullOr(CanonicalUtcTimestamp),
  endedAt: Schema.NullOr(CanonicalUtcTimestamp),
});
export type KinWhyEntry = typeof KinWhyEntry.Type;
export const KinWhyPage = Schema.Struct({
  entries: Schema.Array(KinWhyEntry).check(Schema.isMaxLength(KIN_WHY_PAGE_SIZE)),
  next: Schema.NullOr(KinWhyCursor),
});
const Filter = {
  orgId: KinOrgId,
  chatId: Schema.optionalKey(KinChatId),
  before: Schema.optionalKey(KinWhyCursor),
};
export const KinWhyTurnsInput = Schema.Struct({
  ...Filter,
  messageId: Schema.optionalKey(KinMessageId),
  wakeupId: Schema.optionalKey(KinWakeupId),
  // Only messages that started no turn, so busy turns don't push them past a page.
  noTurn: Schema.optionalKey(Schema.Boolean),
});
export type KinWhyTurnsInput = typeof KinWhyTurnsInput.Type;
export const KinWhyTriggersInput = Schema.Struct(Filter);
export type KinWhyTriggersInput = typeof KinWhyTriggersInput.Type;
export const KinWhyPushInput = Schema.Struct({
  ...Filter,
  personId: Schema.optionalKey(KinPersonId),
});
export type KinWhyPushInput = typeof KinWhyPushInput.Type;
export const KinWhyHeldInput = Schema.Struct(Filter);
export type KinWhyHeldInput = typeof KinWhyHeldInput.Type;
