import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** Someone named on a history line: a person or an agent. */
export const AvalonEngineHistoryActor = Schema.Struct({
  id: Schema.String,
  name: Words,
});
export type AvalonEngineHistoryActor = typeof AvalonEngineHistoryActor.Type;

/** What carried the change through: an agent turn, a coding agent key, or Undo. */
export const AvalonEngineHistoryVia = Schema.Struct({
  kind: Schema.Literals(["agent", "coding_agent", "undo", "other"]),
  id: Schema.optional(Schema.String),
  name: Words,
});
export type AvalonEngineHistoryVia = typeof AvalonEngineHistoryVia.Type;

/** One visible field that changed, before and after in plain words. */
export const AvalonEngineHistoryFieldChange = Schema.Struct({
  field: Name,
  label: Words,
  from: Schema.NullOr(Schema.String),
  to: Schema.NullOr(Schema.String),
  /** Long or multi-line text: drawn stacked instead of inline. */
  long: Schema.optional(Schema.Boolean),
});
export type AvalonEngineHistoryFieldChange = typeof AvalonEngineHistoryFieldChange.Type;

/** One thing that happened on a record or on a record sitting under it, in this viewer's sight. */
export const AvalonEngineHistoryEntry = Schema.Struct({
  seq: NonNegativeInt,
  at: NonNegativeInt,
  record: Schema.Struct({
    id: RecordId,
    kind: Name,
    title: Schema.String,
    one: Words,
    /** True on the opened record itself; false on a record sitting under it. */
    own: Schema.Boolean,
    /** Removed since, so there is no page to open. */
    gone: Schema.optional(Schema.Boolean),
  }),
  op: Schema.Literals(["add", "edit", "move", "reverse"]),
  who: Schema.NullOr(AvalonEngineHistoryActor),
  forWhom: Schema.optional(AvalonEngineHistoryActor),
  via: Schema.optional(AvalonEngineHistoryVia),
  summary: Words,
  changes: Schema.Array(AvalonEngineHistoryFieldChange),
});
export type AvalonEngineHistoryEntry = typeof AvalonEngineHistoryEntry.Type;

/** Whether the viewer's own last change on this record can still be undone on the server. */
export const AvalonEngineUndoOffer = Schema.Struct({
  seq: NonNegativeInt,
  until: NonNegativeInt,
  allowed: Schema.Boolean,
  why: Schema.optional(Words),
});
export type AvalonEngineUndoOffer = typeof AvalonEngineUndoOffer.Type;

export const AvalonEngineHistoryInput = Schema.Struct({
  orgId: AvalonOrgId,
  record: RecordId,
  /** Include changes on records sitting under this one that the viewer can open. Default true. */
  under: Schema.optional(Schema.Boolean),
  /** Page cursor: return entries with `seq < before`. */
  before: Schema.optional(NonNegativeInt),
  limit: Schema.optional(NonNegativeInt),
});
export type AvalonEngineHistoryInput = typeof AvalonEngineHistoryInput.Type;

export const AvalonEngineHistoryPage = Schema.Struct({
  record: RecordId,
  entries: Schema.Array(AvalonEngineHistoryEntry),
  /** Send as `before` for earlier entries. Absent when at the beginning. */
  next: Schema.optional(NonNegativeInt),
  /** Earlier visible entries beyond this page. */
  older: Schema.optional(NonNegativeInt),
  /** Present while the viewer's own last act on this record is within the undo window. */
  undo: Schema.optional(AvalonEngineUndoOffer),
});
export type AvalonEngineHistoryPage = typeof AvalonEngineHistoryPage.Type;

export const AvalonEngineUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  requestId: AvalonRequestId,
  record: RecordId,
  /** When given, refuses if another change happened after this seq. */
  seq: Schema.optional(NonNegativeInt),
});
export type AvalonEngineUndoInput = typeof AvalonEngineUndoInput.Type;

export const AvalonEngineUndoResult = Schema.Union([
  Schema.TaggedStruct("undone", {
    seq: NonNegativeInt,
    wrote: Schema.Array(Schema.Struct({ id: RecordId, kind: Name, rev: NonNegativeInt })),
    say: Words,
    /** What the step had added that is still there, by name. */
    stays: Schema.optional(Words),
    /** Said when some of what the step did stayed on records this person can't open. */
    stayed: Schema.optional(Words),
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
export type AvalonEngineUndoResult = typeof AvalonEngineUndoResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineHistoryRpcs = [
  Rpc.make("avalon.engine.history", {
    payload: AvalonEngineHistoryInput,
    success: AvalonEngineHistoryPage,
    error,
  }),
  Rpc.make("avalon.engine.undo", {
    payload: AvalonEngineUndoInput,
    success: AvalonEngineUndoResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_HISTORY_RPC_SCOPES = {
  "avalon.engine.history": AuthAvalonChatScope,
  "avalon.engine.undo": AuthAvalonChatScope,
} as const;
