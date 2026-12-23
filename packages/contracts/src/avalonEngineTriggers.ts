import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "./avalonChat.ts";

/**
 * What Spaces do by themselves, called automations where people read it: when a record is added, given to someone, reaches a step, becomes late, or a figure
 * crosses a threshold, tell a person or chat, or wake an agent with that record.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const TriggerId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const CurrencyCode = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

export const AvalonEngineTriggerPeriod = Schema.Literals([
  "today",
  "this_month",
  "last_month",
  "this_year",
]);
export type AvalonEngineTriggerPeriod = typeof AvalonEngineTriggerPeriod.Type;

export const AvalonEngineTriggerWhen = Schema.Union([
  Schema.TaggedStruct("added", {
    kind: Name,
  }),
  /** Someone is newly in a person field, by adding the record or by changing it. */
  Schema.TaggedStruct("given", {
    kind: Name,
    field: Name,
  }),
  Schema.TaggedStruct("stage", {
    kind: Name,
    stage: Name,
  }),
  Schema.TaggedStruct("late", {
    kind: Name,
    /** When a kind waits in more than one way, name which wait; omit for any. */
    wait: Schema.optional(Name),
    /** Only once it is this many days late; below zero, this many days before it is due. */
    days: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: -365, maximum: 365 }))),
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
    period: Schema.optional(AvalonEngineTriggerPeriod),
  }),
]);
export type AvalonEngineTriggerWhen = typeof AvalonEngineTriggerWhen.Type;

export const AvalonEngineTriggerAction = Schema.Union([
  Schema.TaggedStruct("tell_person", {
    personId: AvalonPersonId,
    say: Schema.optional(Words.check(Schema.isMaxLength(400))),
  }),
  Schema.TaggedStruct("tell_chat", {
    chatId: AvalonChatId,
    say: Schema.optional(Words.check(Schema.isMaxLength(400))),
  }),
  /** From a Space's own definition: `me`, its roles, and people the record names. */
  Schema.TaggedStruct("tell_them", {
    who: Schema.Array(Name).check(Schema.isMinLength(1)),
    say: Schema.optional(Words.check(Schema.isMaxLength(400))),
  }),
  Schema.TaggedStruct("agent_turn", {
    /** Omit for the agent that looks after the company. */
    agentId: Schema.optional(AvalonAgentId),
    chatId: Schema.optional(AvalonChatId),
    say: Words.check(Schema.isMaxLength(800)),
  }),
]);
export type AvalonEngineTriggerAction = typeof AvalonEngineTriggerAction.Type;

export const AvalonEngineTriggerState = Schema.Literals(["active", "paused", "removed"]);
export type AvalonEngineTriggerState = typeof AvalonEngineTriggerState.Type;

/** A connected app an automation can't work without, and whether there is one now. */
export const AvalonEngineNeed = Schema.Struct({
  /** As the definition names it: mail, calendar, or what the connection is called. */
  need: Words,
  label: Words,
  ready: Schema.Boolean,
});
export type AvalonEngineNeed = typeof AvalonEngineNeed.Type;

export const AvalonEngineTrigger = Schema.Struct({
  triggerId: TriggerId,
  space: Name,
  name: Words,
  when: AvalonEngineTriggerWhen,
  action: AvalonEngineTriggerAction,
  state: AvalonEngineTriggerState,
  /** Whoever switched it on last. It acts as them and has their access. */
  madeBy: Schema.Struct({ id: AvalonPersonId, name: Words }),
  /** Its name in the Space's definition. It comes and goes with the Space, and can only be switched off. */
  part: Schema.optional(Name),
  /** While one of these isn't ready it waits, and nothing is told or lost as a failure. */
  needs: Schema.Array(AvalonEngineNeed),
  pausedWhy: Schema.NullOr(Schema.String),
  runCount: NonNegativeInt,
  lastRanAt: Schema.NullOr(NonNegativeInt),
  createdAt: NonNegativeInt,
  updatedAt: NonNegativeInt,
});
export type AvalonEngineTrigger = typeof AvalonEngineTrigger.Type;

export const AvalonEngineTriggerRun = Schema.Struct({
  fireKey: Schema.String,
  recordId: Schema.NullOr(Schema.String),
  status: Schema.Literals(["ran", "skipped", "failed"]),
  summary: Schema.String,
  at: NonNegativeInt,
});
export type AvalonEngineTriggerRun = typeof AvalonEngineTriggerRun.Type;

export const AvalonEngineTriggersListInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Schema.optional(Name),
  includeRemoved: Schema.optional(Schema.Boolean),
});
export type AvalonEngineTriggersListInput = typeof AvalonEngineTriggersListInput.Type;

export const AvalonEngineTriggerCreateInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  name: Schema.optional(Words.check(Schema.isMaxLength(160))),
  when: AvalonEngineTriggerWhen,
  action: AvalonEngineTriggerAction,
});
export type AvalonEngineTriggerCreateInput = typeof AvalonEngineTriggerCreateInput.Type;

export const AvalonEngineTriggerPauseInput = Schema.Struct({
  orgId: AvalonOrgId,
  triggerId: TriggerId,
  paused: Schema.Boolean,
});
export type AvalonEngineTriggerPauseInput = typeof AvalonEngineTriggerPauseInput.Type;

export const AvalonEngineTriggerRemoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  triggerId: TriggerId,
});
export type AvalonEngineTriggerRemoveInput = typeof AvalonEngineTriggerRemoveInput.Type;

export const AvalonEngineTriggerRunsInput = Schema.Struct({
  orgId: AvalonOrgId,
  triggerId: TriggerId,
  before: Schema.optional(NonNegativeInt),
});
export type AvalonEngineTriggerRunsInput = typeof AvalonEngineTriggerRunsInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineTriggerRpcs = [
  Rpc.make("avalon.engine.triggers", {
    payload: AvalonEngineTriggersListInput,
    success: Schema.Struct({ triggers: Schema.Array(AvalonEngineTrigger) }),
    error,
  }),
  Rpc.make("avalon.engine.triggerCreate", {
    payload: AvalonEngineTriggerCreateInput,
    success: AvalonEngineTrigger,
    error,
  }),
  Rpc.make("avalon.engine.triggerPause", {
    payload: AvalonEngineTriggerPauseInput,
    success: AvalonEngineTrigger,
    error,
  }),
  Rpc.make("avalon.engine.triggerRemove", {
    payload: AvalonEngineTriggerRemoveInput,
    success: AvalonEngineTrigger,
    error,
  }),
  Rpc.make("avalon.engine.triggerRuns", {
    payload: AvalonEngineTriggerRunsInput,
    success: Schema.Struct({
      runs: Schema.Array(AvalonEngineTriggerRun),
      next: Schema.optional(NonNegativeInt),
    }),
    error,
  }),
] as const;

export const AVALON_ENGINE_TRIGGER_RPC_SCOPES = {
  "avalon.engine.triggers": AuthAvalonChatScope,
  "avalon.engine.triggerCreate": AuthAvalonChatScope,
  "avalon.engine.triggerPause": AuthAvalonChatScope,
  "avalon.engine.triggerRemove": AuthAvalonChatScope,
  "avalon.engine.triggerRuns": AuthAvalonChatScope,
} as const;
