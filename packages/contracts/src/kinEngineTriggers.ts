import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinAgentId, KinChatError, KinChatId, KinOrgId, KinPersonId } from "./kinChat.ts";

/**
 * Triggers for dynamic Spaces: when a record is added, reaches a step, becomes late, or a figure
 * crosses a threshold, tell a person or chat, or wake an agent with that record.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const TriggerId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const CurrencyCode = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

export const KinEngineTriggerPeriod = Schema.Literals([
  "today",
  "this_month",
  "last_month",
  "this_year",
]);
export type KinEngineTriggerPeriod = typeof KinEngineTriggerPeriod.Type;

export const KinEngineTriggerWhen = Schema.Union([
  Schema.TaggedStruct("added", {
    kind: Name,
  }),
  Schema.TaggedStruct("stage", {
    kind: Name,
    stage: Name,
  }),
  Schema.TaggedStruct("late", {
    kind: Name,
    /** When a kind waits in more than one way, name which wait; omit for any. */
    wait: Schema.optional(Name),
  }),
  Schema.TaggedStruct("figure", {
    /** Figure name as "space.figure" or "figure" within the trigger's Space. */
    figure: Schema.String.check(
      Schema.isPattern(/^[a-z][a-z0-9_]{0,59}(\.[a-z][a-z0-9_]{0,59})?$/),
    ),
    side: Schema.Literals(["above", "below"]),
    /** Minor units for money figures, or plain number in the figure's own unit. */
    threshold: Schema.Finite,
    currency: Schema.optional(CurrencyCode),
    period: Schema.optional(KinEngineTriggerPeriod),
  }),
]);
export type KinEngineTriggerWhen = typeof KinEngineTriggerWhen.Type;

export const KinEngineTriggerAction = Schema.Union([
  Schema.TaggedStruct("tell_person", {
    personId: KinPersonId,
    say: Schema.optional(Words.check(Schema.isMaxLength(400))),
  }),
  Schema.TaggedStruct("tell_chat", {
    chatId: KinChatId,
    say: Schema.optional(Words.check(Schema.isMaxLength(400))),
  }),
  Schema.TaggedStruct("agent_turn", {
    agentId: KinAgentId,
    chatId: Schema.optional(KinChatId),
    say: Words.check(Schema.isMaxLength(800)),
  }),
]);
export type KinEngineTriggerAction = typeof KinEngineTriggerAction.Type;

export const KinEngineTriggerState = Schema.Literals(["active", "paused", "removed"]);
export type KinEngineTriggerState = typeof KinEngineTriggerState.Type;

export const KinEngineTrigger = Schema.Struct({
  triggerId: TriggerId,
  space: Name,
  name: Words,
  when: KinEngineTriggerWhen,
  action: KinEngineTriggerAction,
  state: KinEngineTriggerState,
  madeBy: Schema.Struct({ id: KinPersonId, name: Words }),
  pausedWhy: Schema.NullOr(Schema.String),
  runCount: NonNegativeInt,
  lastRanAt: Schema.NullOr(NonNegativeInt),
  createdAt: NonNegativeInt,
  updatedAt: NonNegativeInt,
});
export type KinEngineTrigger = typeof KinEngineTrigger.Type;

export const KinEngineTriggerRun = Schema.Struct({
  fireKey: Schema.String,
  recordId: Schema.NullOr(Schema.String),
  status: Schema.Literals(["ran", "skipped", "failed"]),
  summary: Schema.String,
  at: NonNegativeInt,
});
export type KinEngineTriggerRun = typeof KinEngineTriggerRun.Type;

export const KinEngineTriggersListInput = Schema.Struct({
  orgId: KinOrgId,
  space: Schema.optional(Name),
  includeRemoved: Schema.optional(Schema.Boolean),
});
export type KinEngineTriggersListInput = typeof KinEngineTriggersListInput.Type;

export const KinEngineTriggerCreateInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  name: Schema.optional(Words.check(Schema.isMaxLength(160))),
  when: KinEngineTriggerWhen,
  action: KinEngineTriggerAction,
});
export type KinEngineTriggerCreateInput = typeof KinEngineTriggerCreateInput.Type;

export const KinEngineTriggerPauseInput = Schema.Struct({
  orgId: KinOrgId,
  triggerId: TriggerId,
  paused: Schema.Boolean,
});
export type KinEngineTriggerPauseInput = typeof KinEngineTriggerPauseInput.Type;

export const KinEngineTriggerRemoveInput = Schema.Struct({
  orgId: KinOrgId,
  triggerId: TriggerId,
});
export type KinEngineTriggerRemoveInput = typeof KinEngineTriggerRemoveInput.Type;

export const KinEngineTriggerRunsInput = Schema.Struct({
  orgId: KinOrgId,
  triggerId: TriggerId,
  before: Schema.optional(NonNegativeInt),
});
export type KinEngineTriggerRunsInput = typeof KinEngineTriggerRunsInput.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineTriggerRpcs = [
  Rpc.make("kin.engine.triggers", {
    payload: KinEngineTriggersListInput,
    success: Schema.Struct({ triggers: Schema.Array(KinEngineTrigger) }),
    error,
  }),
  Rpc.make("kin.engine.triggerCreate", {
    payload: KinEngineTriggerCreateInput,
    success: KinEngineTrigger,
    error,
  }),
  Rpc.make("kin.engine.triggerPause", {
    payload: KinEngineTriggerPauseInput,
    success: KinEngineTrigger,
    error,
  }),
  Rpc.make("kin.engine.triggerRemove", {
    payload: KinEngineTriggerRemoveInput,
    success: KinEngineTrigger,
    error,
  }),
  Rpc.make("kin.engine.triggerRuns", {
    payload: KinEngineTriggerRunsInput,
    success: Schema.Struct({
      runs: Schema.Array(KinEngineTriggerRun),
      next: Schema.optional(NonNegativeInt),
    }),
    error,
  }),
] as const;

export const KIN_ENGINE_TRIGGER_RPC_SCOPES = {
  "kin.engine.triggers": AuthKinChatScope,
  "kin.engine.triggerCreate": AuthKinChatScope,
  "kin.engine.triggerPause": AuthKinChatScope,
  "kin.engine.triggerRemove": AuthKinChatScope,
  "kin.engine.triggerRuns": AuthKinChatScope,
} as const;
