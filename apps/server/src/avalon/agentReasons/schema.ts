import * as Schema from "effect/Schema";

import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonTroubleCause } from "@t3tools/contracts/avalonHostCare";
import { CanonicalUtcTimestamp, AvalonEventId } from "@t3tools/contracts/avalonLead";
import { AvalonPushPlatform } from "@t3tools/contracts/avalonPush";
import {
  AvalonTrimmedText,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";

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
    "at_computer",
    "read_at_computer",
    "no_longer_reads",
    "muted",
    "quiet_hours",
    "off_hours",
    "away",
    "card_silent",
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
    "awaiting_answer",
    "next_check_in",
  ]),
]);
export type AvalonWhyCode = typeof AvalonWhyCode.Type;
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
};
export const AvalonWhyTurnsInput = Schema.Struct(Filter);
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
