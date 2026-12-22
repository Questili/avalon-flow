import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinEngineCommand } from "./kinEngine.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Cursor = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const PersonId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const When = NonNegativeInt;

/**
 * Subscribe to live changes for an open Space page, record page, or the company's Spaces list.
 * Sends nothing for hidden records or unrelated Spaces; `cursor` is opaque so gaps reveal nothing.
 */
export const KinEngineLiveSubscribeInput = Schema.Struct({
  orgId: KinOrgId,
  space: Schema.optional(Name),
  screen: Schema.optional(Name),
  record: Schema.optional(RecordId),
  after: Schema.optional(Cursor),
  /** Before there is a cursor: the `seq` of the page already held, so nothing since it is missed. */
  seq: Schema.optional(NonNegativeInt),
});
export type KinEngineLiveSubscribeInput = typeof KinEngineLiveSubscribeInput.Type;

export const KinEngineLiveEvent = Schema.Union([
  Schema.TaggedStruct("ready", {
    cursor: Cursor,
  }),
  Schema.TaggedStruct("changed", {
    cursor: Cursor,
    /** Kinds touched on this page that this person can see. */
    kinds: Schema.Array(Name),
    /** Specific visible records touched, capped for bursts. */
    records: Schema.Array(RecordId),
    /** True when a Space definition, pause state, or this viewer's roles changed. */
    definition: Schema.Boolean,
    /** True when a burst or restart collapsed into one reload. */
    reload: Schema.optional(Schema.Boolean),
  }),
]);
export type KinEngineLiveEvent = typeof KinEngineLiveEvent.Type;

/** Advances this person's "last looked" mark for a Space or one record inside it. */
export const KinEngineLookInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  record: Schema.optional(RecordId),
});
export type KinEngineLookInput = typeof KinEngineLookInput.Type;

export const KinEngineLookResult = Schema.Struct({
  lookedAt: When,
});
export type KinEngineLookResult = typeof KinEngineLookResult.Type;

export const KinEngineSinceLookedInput = Schema.Struct({
  orgId: KinOrgId,
  /** Omit to read counts across every Space this person can open. */
  space: Schema.optional(Name),
  record: Schema.optional(RecordId),
});
export type KinEngineSinceLookedInput = typeof KinEngineSinceLookedInput.Type;

export const KinEngineSinceItem = Schema.Struct({
  id: RecordId,
  kind: Name,
  title: Schema.String,
  op: Schema.Literals(["add", "edit", "move", "reverse"]),
  by: Schema.Struct({ id: PersonId, name: Words }),
  via: Schema.optional(Words),
  at: When,
  summary: Words,
});
export type KinEngineSinceItem = typeof KinEngineSinceItem.Type;

export const KinEngineSpaceSince = Schema.Struct({
  space: Name,
  /** Null on a person's first visit before any look was recorded. */
  lookedAt: Schema.NullOr(When),
  total: NonNegativeInt,
  added: NonNegativeInt,
  changed: NonNegativeInt,
  capped: Schema.Boolean,
  items: Schema.Array(KinEngineSinceItem),
});
export type KinEngineSpaceSince = typeof KinEngineSpaceSince.Type;

export const KinEngineSinceLookedResult = Schema.Struct({
  spaces: Schema.Array(KinEngineSpaceSince),
});
export type KinEngineSinceLookedResult = typeof KinEngineSinceLookedResult.Type;

export const KinEngineSightInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  record: RecordId,
});
export type KinEngineSightInput = typeof KinEngineSightInput.Type;

export const KinEngineSightPerson = Schema.Struct({
  id: PersonId,
  name: Words,
  self: Schema.Boolean,
  owner: Schema.Boolean,
  /** Plain-English reason, using only facts the asker may already see. */
  why: Words,
});
export type KinEngineSightPerson = typeof KinEngineSightPerson.Type;

export const KinEngineSightResult = Schema.Struct({
  record: RecordId,
  people: Schema.Array(KinEngineSightPerson),
});
export type KinEngineSightResult = typeof KinEngineSightResult.Type;

export const KinEngineSightChangeInput = Schema.Struct({
  orgId: KinOrgId,
  commands: Schema.Array(KinEngineCommand).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type KinEngineSightChangeInput = typeof KinEngineSightChangeInput.Type;

export const KinEngineSightMove = Schema.Struct({
  personId: PersonId,
  name: Words,
  self: Schema.Boolean,
  recordId: RecordId,
  recordTitle: Schema.String,
  kind: Name,
  why: Words,
  /** Linked records this viewer can open that the person would also lose sight of. */
  alsoCount: Schema.optional(NonNegativeInt),
});
export type KinEngineSightMove = typeof KinEngineSightMove.Type;

export const KinEngineSightChangeResult = Schema.Struct({
  loses: Schema.Array(KinEngineSightMove),
  gains: Schema.Array(KinEngineSightMove),
  refused: Schema.optional(Words),
});
export type KinEngineSightChangeResult = typeof KinEngineSightChangeResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineLiveRpcs = [
  Rpc.make("kin.engine.live", {
    payload: KinEngineLiveSubscribeInput,
    success: KinEngineLiveEvent,
    error,
    stream: true,
  }),
  Rpc.make("kin.engine.look", {
    payload: KinEngineLookInput,
    success: KinEngineLookResult,
    error,
  }),
  Rpc.make("kin.engine.sinceLooked", {
    payload: KinEngineSinceLookedInput,
    success: KinEngineSinceLookedResult,
    error,
  }),
  Rpc.make("kin.engine.sight", {
    payload: KinEngineSightInput,
    success: KinEngineSightResult,
    error,
  }),
  Rpc.make("kin.engine.sightChange", {
    payload: KinEngineSightChangeInput,
    success: KinEngineSightChangeResult,
    error,
  }),
] as const;

export const KIN_ENGINE_LIVE_RPC_SCOPES = {
  "kin.engine.live": AuthKinChatScope,
  "kin.engine.look": AuthKinChatScope,
  "kin.engine.sinceLooked": AuthKinChatScope,
  "kin.engine.sight": AuthKinChatScope,
  "kin.engine.sightChange": AuthKinChatScope,
} as const;

export const KIN_ENGINE_LIVE_RPC_ACCESS = {
  "kin.engine.live": "person",
  "kin.engine.look": "person",
  "kin.engine.sinceLooked": "person",
  "kin.engine.sight": "person",
  "kin.engine.sightChange": "person",
} as const;

export const KIN_ENGINE_LIVE_RPC_AGGREGATES = {
  "kin.engine.live": "kin-spaces",
  "kin.engine.look": "kin-spaces",
  "kin.engine.sinceLooked": "kin-spaces",
  "kin.engine.sight": "kin-spaces",
  "kin.engine.sightChange": "kin-spaces",
} as const;
