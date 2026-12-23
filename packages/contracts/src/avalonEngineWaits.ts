import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** One unfinished record in a live Space that is waiting on someone. */
export const AvalonEngineWaitItem = Schema.Struct({
  space: Name,
  spaceName: Words,
  kind: Name,
  kindLabel: Words,
  recordId: RecordId,
  wait: Name,
  title: Schema.String,
  /** What it is for or part of, by name: an invoice's client, a step's task. */
  of: Schema.optional(Schema.String),
  say: Schema.optional(Words),
  /** Day ("2026-12-22") or moment ("2026-12-22T09:30") on the company's clock, when visible. */
  by: Schema.optional(Schema.String),
  late: Schema.Boolean,
  dueToday: Schema.Boolean,
});
export type AvalonEngineWaitItem = typeof AvalonEngineWaitItem.Type;

export const AvalonEngineWaitsResult = Schema.Struct({
  asOf: Schema.String,
  total: NonNegativeInt,
  late: NonNegativeInt,
  /** Waiting records on this viewer per Space id, for sidebar and dock badges. */
  bySpace: Schema.Record(Schema.String, NonNegativeInt),
  items: Schema.Array(AvalonEngineWaitItem),
});
export type AvalonEngineWaitsResult = typeof AvalonEngineWaitsResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineWaitsRpcs = [
  Rpc.make("avalon.engine.waits", {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: AvalonEngineWaitsResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_WAITS_RPC_SCOPES = {
  "avalon.engine.waits": AuthAvalonChatScope,
} as const;
