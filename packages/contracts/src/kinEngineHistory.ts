import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinRequestId } from "./kinSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** Someone named on a history line: a person or an agent. */
export const KinEngineHistoryActor = Schema.Struct({
  id: Schema.String,
  name: Words,
});
export type KinEngineHistoryActor = typeof KinEngineHistoryActor.Type;

/** What carried the change through: an agent turn, a coding agent key, or Undo. */
export const KinEngineHistoryVia = Schema.Struct({
  kind: Schema.Literals(["agent", "coding_agent", "undo", "other"]),
  id: Schema.optional(Schema.String),
  name: Words,
});
export type KinEngineHistoryVia = typeof KinEngineHistoryVia.Type;

/** One visible field that changed, before and after in plain words. */
export const KinEngineHistoryFieldChange = Schema.Struct({
  field: Name,
  label: Words,
  from: Schema.NullOr(Schema.String),
  to: Schema.NullOr(Schema.String),
  /** Long or multi-line text: drawn stacked instead of inline. */
  long: Schema.optional(Schema.Boolean),
});
export type KinEngineHistoryFieldChange = typeof KinEngineHistoryFieldChange.Type;

/** One thing that happened on a record or on a record sitting under it, in this viewer's sight. */
export const KinEngineHistoryEntry = Schema.Struct({
  seq: NonNegativeInt,
  at: NonNegativeInt,
  record: Schema.Struct({
    id: RecordId,
    kind: Name,
    title: Schema.String,
    one: Words,
    /** True on the opened record itself; false on a record sitting under it. */
    own: Schema.Boolean,
  }),
  op: Schema.Literals(["add", "edit", "move", "reverse"]),
  who: Schema.NullOr(KinEngineHistoryActor),
  forWhom: Schema.optional(KinEngineHistoryActor),
  via: Schema.optional(KinEngineHistoryVia),
  summary: Words,
  changes: Schema.Array(KinEngineHistoryFieldChange),
});
export type KinEngineHistoryEntry = typeof KinEngineHistoryEntry.Type;

/** Whether the viewer's own last change on this record can still be undone on the server. */
export const KinEngineUndoOffer = Schema.Struct({
  seq: NonNegativeInt,
  until: NonNegativeInt,
  allowed: Schema.Boolean,
  why: Schema.optional(Words),
});
export type KinEngineUndoOffer = typeof KinEngineUndoOffer.Type;

export const KinEngineHistoryInput = Schema.Struct({
  orgId: KinOrgId,
  record: RecordId,
  /** Include changes on records sitting under this one that the viewer can open. Default true. */
  under: Schema.optional(Schema.Boolean),
  /** Page cursor: return entries with `seq < before`. */
  before: Schema.optional(NonNegativeInt),
  limit: Schema.optional(NonNegativeInt),
});
export type KinEngineHistoryInput = typeof KinEngineHistoryInput.Type;

export const KinEngineHistoryPage = Schema.Struct({
  record: RecordId,
  entries: Schema.Array(KinEngineHistoryEntry),
  /** Send as `before` for earlier entries. Absent when at the beginning. */
  next: Schema.optional(NonNegativeInt),
  /** Earlier visible entries beyond this page. */
  older: Schema.optional(NonNegativeInt),
  /** Present while the viewer's own last act on this record is within the undo window. */
  undo: Schema.optional(KinEngineUndoOffer),
});
export type KinEngineHistoryPage = typeof KinEngineHistoryPage.Type;

export const KinEngineUndoInput = Schema.Struct({
  orgId: KinOrgId,
  requestId: KinRequestId,
  record: RecordId,
  /** When given, refuses if another change happened after this seq. */
  seq: Schema.optional(NonNegativeInt),
});
export type KinEngineUndoInput = typeof KinEngineUndoInput.Type;

export const KinEngineUndoResult = Schema.Union([
  Schema.TaggedStruct("undone", {
    seq: NonNegativeInt,
    wrote: Schema.Array(Schema.Struct({ id: RecordId, kind: Name, rev: NonNegativeInt })),
    say: Words,
    /** What the step had added that is still there, by name. */
    stays: Schema.optional(Words),
  }),
  Schema.TaggedStruct("refused", {
    say: Words,
    reason: Schema.Literals([
      "expired",
      "not_yours",
      "superseded",
      "not_allowed",
      "posted",
      "rule",
      "paused",
      "nothing",
    ]),
  }),
]);
export type KinEngineUndoResult = typeof KinEngineUndoResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineHistoryRpcs = [
  Rpc.make("kin.engine.history", {
    payload: KinEngineHistoryInput,
    success: KinEngineHistoryPage,
    error,
  }),
  Rpc.make("kin.engine.undo", {
    payload: KinEngineUndoInput,
    success: KinEngineUndoResult,
    error,
  }),
] as const;

export const KIN_ENGINE_HISTORY_RPC_SCOPES = {
  "kin.engine.history": AuthKinChatScope,
  "kin.engine.undo": AuthKinChatScope,
} as const;
