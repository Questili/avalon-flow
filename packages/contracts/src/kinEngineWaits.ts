import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** One unfinished record in a live Space that is waiting on someone. */
export const KinEngineWaitItem = Schema.Struct({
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
export type KinEngineWaitItem = typeof KinEngineWaitItem.Type;

export const KinEngineWaitsResult = Schema.Struct({
  asOf: Schema.String,
  total: NonNegativeInt,
  late: NonNegativeInt,
  /** Waiting records on this viewer per Space id, for sidebar and dock badges. */
  bySpace: Schema.Record(Schema.String, NonNegativeInt),
  items: Schema.Array(KinEngineWaitItem),
});
export type KinEngineWaitsResult = typeof KinEngineWaitsResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineWaitsRpcs = [
  Rpc.make("kin.engine.waits", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: KinEngineWaitsResult,
    error,
  }),
] as const;

export const KIN_ENGINE_WAITS_RPC_SCOPES = {
  "kin.engine.waits": AuthKinChatScope,
} as const;
