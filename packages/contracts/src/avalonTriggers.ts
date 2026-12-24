import * as Schema from "effect/Schema";

import { NonNegativeInt, ScheduledTaskId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import { AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { CanonicalUtcTimestamp, GithubRepoSlug, AvalonMemoryItemId } from "./avalonLead.ts";
import { ScheduledTaskUpsertSchedule, ScheduledTaskWebhookDeliveryId } from "./scheduledTask.ts";

import { TimeOfDay, TimeZone } from "./avalonTime.ts";

export { canonicalTimeZone, TimeZone as AvalonTimeZone } from "./avalonTime.ts";

const [interval, fixedTime, once] = ScheduledTaskUpsertSchedule.members;
const Weekday = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }));

export const AvalonTriggerFireId = avalonEntityId("AvalonTriggerFireId");
export type AvalonTriggerFireId = typeof AvalonTriggerFireId.Type;
export const AvalonWebhookSourceId = avalonEntityId("AvalonWebhookSourceId");
export type AvalonWebhookSourceId = typeof AvalonWebhookSourceId.Type;

export const AvalonTriggerId = avalonEntityId("AvalonTriggerId");
export type AvalonTriggerId = typeof AvalonTriggerId.Type;

export const AvalonRoutine = Schema.Literals([
  "morning_brief",
  "evening_summary",
  "dream",
  "dream_full",
  "owner_check",
]);
export type AvalonRoutine = typeof AvalonRoutine.Type;

export const AvalonWatchdog = Schema.Literals([
  "github_recheck",
  "stale_review",
  "promise_overdue",
  "objective_at_risk",
  "index_freshness",
  "trigger_reconcile",
]);
export type AvalonWatchdog = typeof AvalonWatchdog.Type;

export const AvalonTriggerSchedule = Schema.Union([interval, fixedTime, once]);
export type AvalonTriggerSchedule = typeof AvalonTriggerSchedule.Type;

export const AvalonTriggerSubject = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("deferral"),
    itemId: AvalonMemoryItemId,
    phase: Schema.Literals(["heads_up", "due"]),
  }),
  Schema.Struct({ type: Schema.Literal("reminder"), itemId: AvalonMemoryItemId }),
  Schema.Struct({
    type: Schema.Literal("followup"),
    itemId: AvalonMemoryItemId,
    person: AvalonPersonId,
  }),
  Schema.Struct({ type: Schema.Literal("routine"), routine: AvalonRoutine }),
  Schema.Struct({ type: Schema.Literal("watchdog"), watchdog: AvalonWatchdog }),
  Schema.Struct({ type: Schema.Literal("scheduled_task"), itemId: AvalonMemoryItemId }),
]);
export type AvalonTriggerSubject = typeof AvalonTriggerSubject.Type;

export const AvalonTrigger = Schema.Struct({
  id: AvalonTriggerId,
  orgId: AvalonOrgId,
  subject: AvalonTriggerSubject,
  schedule: AvalonTriggerSchedule,
  timeZone: TimeZone,
  enabled: Schema.Boolean,
  nextRunAt: Schema.NullOr(Schema.toEncoded(CanonicalUtcTimestamp)),
  lastFireId: Schema.NullOr(AvalonTriggerFireId),
  createdAt: Schema.toEncoded(CanonicalUtcTimestamp),
  updatedAt: Schema.toEncoded(CanonicalUtcTimestamp),
});
export type AvalonTrigger = typeof AvalonTrigger.Type;

export const AvalonTriggerFired = Schema.Struct({
  fireId: AvalonTriggerFireId,
  orgId: AvalonOrgId,
  dueAt: Schema.toEncoded(CanonicalUtcTimestamp),
  firedAt: Schema.toEncoded(CanonicalUtcTimestamp),
  lateByMs: NonNegativeInt,
  payload: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("time"),
      triggerId: AvalonTriggerId,
      subject: AvalonTriggerSubject,
    }),
    Schema.Struct({
      kind: Schema.Literal("github"),
      sourceId: AvalonWebhookSourceId,
      scheduledTaskId: ScheduledTaskId,
      deliveryId: ScheduledTaskWebhookDeliveryId,
    }),
    /** TRIG-6 asks TRIG-10's sweep to re-read GitHub; `repo: null` means every scoped repo. */
    Schema.Struct({
      kind: Schema.Literal("github_recheck"),
      repo: Schema.NullOr(GithubRepoSlug),
      reason: Schema.Literals(["delivery_missing", "body_unparseable", "repo_unknown", "stale"]),
      sourceFireId: AvalonTriggerFireId,
    }),
  ]),
});
export type AvalonTriggerFired = typeof AvalonTriggerFired.Type;

export const AvalonGithubEvent = Schema.Struct({
  orgId: AvalonOrgId,
  deliveryId: TrimmedNonEmptyString,
  event: Schema.String,
  action: Schema.NullOr(Schema.String),
  repo: Schema.String,
  number: Schema.NullOr(Schema.Int),
  headSha: Schema.NullOr(Schema.String),
  sender: Schema.String,
  receivedAt: Schema.toEncoded(CanonicalUtcTimestamp),
  heldByRelay: Schema.Boolean,
  bodyTruncated: Schema.Boolean,
  payload: Schema.Unknown,
});
export type AvalonGithubEvent = typeof AvalonGithubEvent.Type;

export const AvalonTriggerSettings = Schema.Struct({
  orgId: AvalonOrgId,
  timeZone: TimeZone,
  morningBrief: TimeOfDay,
  eveningSummary: TimeOfDay,
  dream: TimeOfDay,
  fullRebuildWeekday: Weekday,
  ownerCheckWeekday: Weekday,
  ownerCheck: TimeOfDay,
  quietHours: Schema.Struct({ from: TimeOfDay, to: TimeOfDay }),
});
export type AvalonTriggerSettings = typeof AvalonTriggerSettings.Type;

export const AvalonOwnerTimeZoneGetInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonOwnerTimeZoneGetInput = typeof AvalonOwnerTimeZoneGetInput.Type;
const companyZone = { orgId: AvalonOrgId, timeZone: TimeZone };
/** `chosen` when a person picked it. Without it a device reports its own, kept only while none is set. */
export const AvalonOwnerTimeZone = Schema.Struct({
  ...companyZone,
  chosen: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonOwnerTimeZone = typeof AvalonOwnerTimeZone.Type;
/** The zone Avalon uses; `fromHost` while the owner has set none and the host's stands in. */
export const AvalonOwnerTimeZoneRead = Schema.Struct({
  ...companyZone,
  fromHost: Schema.optionalKey(Schema.Literal(true)),
});
export type AvalonOwnerTimeZoneRead = typeof AvalonOwnerTimeZoneRead.Type;
