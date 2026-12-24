import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonEngineCommand } from "./avalonEngine.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Cursor = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const PersonId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/**
 * Subscribe to live changes for an open Space page, record page, or the company's Spaces list.
 * Sends nothing for hidden records or unrelated Spaces; `cursor` is opaque so gaps reveal nothing.
 */
export const AvalonEngineLiveSubscribeInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Schema.optional(Name),
  screen: Schema.optional(Name),
  record: Schema.optional(RecordId),
  after: Schema.optional(Cursor),
  /** Before there is a cursor: the `seq` of the page already held, so nothing since it is missed. */
  seq: Schema.optional(NonNegativeInt),
});
export type AvalonEngineLiveSubscribeInput = typeof AvalonEngineLiveSubscribeInput.Type;

export const AvalonEngineLiveEvent = Schema.Union([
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
export type AvalonEngineLiveEvent = typeof AvalonEngineLiveEvent.Type;

export const AvalonEngineSightInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  record: RecordId,
});
export type AvalonEngineSightInput = typeof AvalonEngineSightInput.Type;

export const AvalonEngineSightPerson = Schema.Struct({
  id: PersonId,
  name: Words,
  self: Schema.Boolean,
  owner: Schema.Boolean,
  /** Plain-English reason, using only facts the asker may already see. */
  why: Words,
});
export type AvalonEngineSightPerson = typeof AvalonEngineSightPerson.Type;

export const AvalonEngineSightResult = Schema.Struct({
  record: RecordId,
  people: Schema.Array(AvalonEngineSightPerson),
});
export type AvalonEngineSightResult = typeof AvalonEngineSightResult.Type;

export const AvalonEngineSightChangeInput = Schema.Struct({
  orgId: AvalonOrgId,
  commands: Schema.Array(AvalonEngineCommand).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type AvalonEngineSightChangeInput = typeof AvalonEngineSightChangeInput.Type;

export const AvalonEngineSightMove = Schema.Struct({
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
export type AvalonEngineSightMove = typeof AvalonEngineSightMove.Type;

export const AvalonEngineSightChangeResult = Schema.Struct({
  loses: Schema.Array(AvalonEngineSightMove),
  gains: Schema.Array(AvalonEngineSightMove),
  refused: Schema.optional(Words),
});
export type AvalonEngineSightChangeResult = typeof AvalonEngineSightChangeResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineLiveRpcs = [
  Rpc.make("avalon.engine.live", {
    payload: AvalonEngineLiveSubscribeInput,
    success: AvalonEngineLiveEvent,
    error,
    stream: true,
  }),
  // No screen asks these two yet: "Who can open this" on a record, and who loses it before a save.
  Rpc.make("avalon.engine.sight", {
    payload: AvalonEngineSightInput,
    success: AvalonEngineSightResult,
    error,
  }),
  Rpc.make("avalon.engine.sightChange", {
    payload: AvalonEngineSightChangeInput,
    success: AvalonEngineSightChangeResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_LIVE_RPC_SCOPES = {
  "avalon.engine.live": AuthAvalonChatScope,
  "avalon.engine.sight": AuthAvalonChatScope,
  "avalon.engine.sightChange": AuthAvalonChatScope,
} as const;

export const AVALON_ENGINE_LIVE_RPC_ACCESS = {
  "avalon.engine.live": "person",
  "avalon.engine.sight": "person",
  "avalon.engine.sightChange": "person",
} as const;

export const AVALON_ENGINE_LIVE_RPC_AGGREGATES = {
  "avalon.engine.live": "avalon-spaces",
  "avalon.engine.sight": "avalon-spaces",
  "avalon.engine.sightChange": "avalon-spaces",
} as const;
