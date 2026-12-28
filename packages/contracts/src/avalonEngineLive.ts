import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Cursor = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));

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

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineLiveRpcs = [
  Rpc.make("avalon.engine.live", {
    payload: AvalonEngineLiveSubscribeInput,
    success: AvalonEngineLiveEvent,
    error,
    stream: true,
  }),
] as const;

export const AVALON_ENGINE_LIVE_RPC_SCOPES = {
  "avalon.engine.live": AuthAvalonChatScope,
} as const;

export const AVALON_ENGINE_LIVE_RPC_ACCESS = {
  "avalon.engine.live": "person",
} as const;

export const AVALON_ENGINE_LIVE_RPC_AGGREGATES = {
  "avalon.engine.live": "avalon-spaces",
} as const;
