import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import {
  KinAgentId,
  KinChatError,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
} from "./kinChat.ts";
import { KinTroubleCause } from "./kinHostCare.ts";
import { CanonicalUtcTimestamp, KinEventId } from "./kinLead.ts";
import { KinPushPlatform } from "./kinPush.ts";
import { kinEntityId } from "./kinSchemas.ts";

export const KIN_WHY_PAGE_SIZE = 50;
export const KinWhyId = kinEntityId("KinWhyId");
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
  // Only messages that started no turn, so busy turns don't push them past a page. An older host
  // ignores it and sends everything, which the client narrows.
  noTurn: Schema.optionalKey(Schema.Boolean),
});
export type KinWhyTurnsInput = typeof KinWhyTurnsInput.Type;
export const KinWhyTriggersInput = Schema.Struct(Filter);
export type KinWhyTriggersInput = typeof KinWhyTriggersInput.Type;
export const KinWhyChatInput = Schema.Struct({
  ...Filter,
  chatId: KinChatId,
  messageId: Schema.optionalKey(KinMessageId),
  wakeupId: Schema.optionalKey(KinWakeupId),
});
export type KinWhyChatInput = typeof KinWhyChatInput.Type;
export const KinWhyPushInput = Schema.Struct({
  ...Filter,
  personId: Schema.optionalKey(KinPersonId),
});
export type KinWhyPushInput = typeof KinWhyPushInput.Type;
export const KinWhyHeldInput = Schema.Struct(Filter);
export type KinWhyHeldInput = typeof KinWhyHeldInput.Type;
const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
const KinWhyHealthKind = Schema.Literals([
  "agent_units",
  "teammate_units",
  "delegated_units",
  "scheduled_runs",
  "shared_memory_writes",
  "shared_memory_bytes",
  "pictures",
  "mail_rule_allowance",
  "host_trouble",
  "hidden_model",
  "provider_plan",
  "migration",
  "memory_repository",
  "github_guard",
  "background_errors",
  "mail_sender_checks",
]);
/**
 * Health kinds newer than older phones: `kin.why.health` omits them unless listed in `acceptKinds`,
 * so an older client never receives a kind or code literal it cannot decode.
 */
export const KIN_WHY_HEALTH_LATER_KINDS = ["mail_sender_checks"] as const;
const KinWhyHealthCursor = Schema.Struct({ kind: KinWhyHealthKind, id: KinWhyId });
export const KinWhyHealthInput = Schema.Struct({
  orgId: KinOrgId,
  after: Schema.optionalKey(KinWhyHealthCursor),
  /** The later kinds (`KIN_WHY_HEALTH_LATER_KINDS`) this client reads; absent, none of them. */
  acceptKinds: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(Schema.isMaxLength(20)),
  ),
});
export type KinWhyHealthInput = typeof KinWhyHealthInput.Type;
const Quantity = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
export const KinWhyHealthEntry = Schema.Struct({
  ...KinWhyHealthCursor.fields,
  code: KinWhyCode,
  used: Schema.NullOr(Quantity),
  limit: Schema.NullOr(Quantity),
  resetsAt: Schema.NullOr(CanonicalUtcTimestamp),
  at: Schema.NullOr(CanonicalUtcTimestamp),
  personId: Schema.NullOr(KinPersonId),
  personName: Schema.NullOr(KinTrimmedText),
  providerId: Schema.NullOr(KinWhyId),
  mailbox: Schema.optionalKey(KinTrimmedText),
  total: Schema.optionalKey(Quantity),
});
export type KinWhyHealthEntry = typeof KinWhyHealthEntry.Type;
const KinWhyHealthPage = Schema.Struct({
  entries: Schema.Array(KinWhyHealthEntry).check(Schema.isMaxLength(KIN_WHY_PAGE_SIZE)),
  next: Schema.NullOr(KinWhyHealthCursor),
});
export const KinWhyRpcs = [
  Rpc.make("kin.why.held", { payload: KinWhyHeldInput, success: KinWhyPage, error }),
  Rpc.make("kin.why.health", { payload: KinWhyHealthInput, success: KinWhyHealthPage, error }),
  Rpc.make("kin.why.push", { payload: KinWhyPushInput, success: KinWhyPage, error }),
  Rpc.make("kin.why.chat", { payload: KinWhyChatInput, success: KinWhyPage, error }),
  Rpc.make("kin.why.triggers", { payload: KinWhyTriggersInput, success: KinWhyPage, error }),
  Rpc.make("kin.why.turns", { payload: KinWhyTurnsInput, success: KinWhyPage, error }),
] as const;
export const KIN_WHY_RPC_SCOPES = {
  "kin.why.chat": AuthKinChatScope,
  "kin.why.held": AuthKinChatScope,
  "kin.why.health": AuthKinChatScope,
  "kin.why.push": AuthKinChatScope,
  "kin.why.turns": AuthKinChatScope,
  "kin.why.triggers": AuthKinChatScope,
} as const;
