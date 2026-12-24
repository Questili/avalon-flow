import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import {
  AvalonEngineDoable,
  AvalonEngineSentField,
  AvalonEngineSentFields,
} from "./avalonEngine.ts";
import { AvalonEngineViewFilter } from "./avalonEngineViews.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

/**
 * One change to many records at once: looked at first, then saved in one step or not at all, and
 * taken back by one Undo. Each record goes through the same rules and rights as a change on its own.
 */

/** The rules of every record are asked at once, holding the company's records meanwhile. */
export const AVALON_ENGINE_MANY_MAX = 5_000;

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const PersonId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Words = AvalonTrimmedText;
const Ids = Schema.Array(RecordId).check(Schema.isMaxLength(AVALON_ENGINE_MANY_MAX));

export const AvalonEngineManyPick = Schema.Union([
  /** Everything a list holds as its reader narrowed it, on screen or not. */
  Schema.TaggedStruct("list", {
    space: Name,
    screen: Name,
    block: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    record: Schema.optional(RecordId),
    search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
    filters: Schema.optional(Schema.Array(AvalonEngineViewFilter).check(Schema.isMaxLength(12))),
    /** All but these. */
    without: Schema.optional(Ids),
  }),
  /** These, all of one kind. */
  Schema.TaggedStruct("some", { ids: Ids.check(Schema.isMinLength(1)) }),
  /** Every unfinished record this person looks after, in any Space the asker can open. */
  Schema.TaggedStruct("person", { person: PersonId }),
]);
export type AvalonEngineManyPick = typeof AvalonEngineManyPick.Type;

export const AvalonEngineManyChange = Schema.Union([
  /** One field, the same on each. */
  Schema.TaggedStruct("set", { with: AvalonEngineSentFields }),
  /** One field, and what it is on each: marks for a class, typed down the list. Goes with `some`. */
  Schema.TaggedStruct("column", {
    field: Name,
    values: Schema.Array(Schema.Struct({ id: RecordId, value: AvalonEngineSentField })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_ENGINE_MANY_MAX),
    ),
  }),
  Schema.TaggedStruct("move", { by: Name, with: Schema.optional(AvalonEngineSentFields) }),
  Schema.TaggedStruct("remove", {}),
  /** Someone else looks after them from now on. Only for what a person looks after. */
  Schema.TaggedStruct("give", { to: PersonId }),
]);
export type AvalonEngineManyChange = typeof AvalonEngineManyChange.Type;

const Pick = { orgId: AvalonOrgId, pick: AvalonEngineManyPick };

export const AvalonEngineManyOptionsInput = Schema.Struct(Pick);
export type AvalonEngineManyOptionsInput = typeof AvalonEngineManyOptionsInput.Type;
export const AvalonEngineManyOptions = Schema.Struct({
  count: NonNegativeInt,
  one: Words,
  many: Words,
  /** What this person may do to records of this kind: "edit" asks every field they may change. */
  can: Schema.Array(AvalonEngineDoable),
});
export type AvalonEngineManyOptions = typeof AvalonEngineManyOptions.Type;

export const AvalonEngineManyCheckInput = Schema.Struct({
  ...Pick,
  change: AvalonEngineManyChange,
});
export type AvalonEngineManyCheckInput = typeof AvalonEngineManyCheckInput.Type;

/** Records that stay as they are for the same reason. */
export const AvalonEngineManyStay = Schema.Struct({
  say: Words,
  count: NonNegativeInt,
  /** The first of them. `count` says how many there are. */
  records: Schema.Array(Schema.Struct({ id: RecordId, kind: Name, title: Schema.String })),
});
export type AvalonEngineManyStay = typeof AvalonEngineManyStay.Type;

export const AvalonEngineManyCheck = Schema.Struct({
  /** How many were chosen. */
  count: NonNegativeInt,
  changes: NonNegativeInt,
  /** Already as asked, so nothing is written for them. */
  same: NonNegativeInt,
  stays: Schema.Array(AvalonEngineManyStay),
  /** "3 deals and 2 tasks": what would change, in the words of their Spaces. */
  what: Schema.String,
  /** Whether one Undo takes it back, and why not. */
  undo: Schema.Struct({ can: Schema.Boolean, why: Schema.optional(Words) }),
  /** What else to know first. */
  notices: Schema.Array(Words),
  /** Send it back to save exactly this. */
  fingerprint: Schema.String,
});
export type AvalonEngineManyCheck = typeof AvalonEngineManyCheck.Type;

export const AvalonEngineManyApplyInput = Schema.Struct({
  ...AvalonEngineManyCheckInput.fields,
  requestId: AvalonRequestId,
  fingerprint: Schema.String,
});
export type AvalonEngineManyApplyInput = typeof AvalonEngineManyApplyInput.Type;
export const AvalonEngineManyApplied = Schema.Struct({
  batch: Schema.String,
  seq: NonNegativeInt,
  changes: NonNegativeInt,
  undo: Schema.Boolean,
});
export type AvalonEngineManyApplied = typeof AvalonEngineManyApplied.Type;

export const AvalonEngineManyUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  batch: Schema.String,
});
export type AvalonEngineManyUndoInput = typeof AvalonEngineManyUndoInput.Type;
export const AvalonEngineManyUndone = Schema.Struct({
  /** How many went back. 0 with `stayed`: a number would tell how many stayed unseen. */
  changes: NonNegativeInt,
  /** The ones somebody changed since, or a rule now keeps as they are. */
  stays: Schema.Array(AvalonEngineManyStay),
  /** Said when some stayed on records this person can't open. */
  stayed: Schema.optional(Words),
});
export type AvalonEngineManyUndone = typeof AvalonEngineManyUndone.Type;

export const AvalonEngineManyHeldInput = Schema.Struct({ orgId: AvalonOrgId, person: PersonId });
export type AvalonEngineManyHeldInput = typeof AvalonEngineManyHeldInput.Type;
/** What someone looks after that isn't finished, as far as the asker can see. */
export const AvalonEngineManyHeld = Schema.Struct({
  count: NonNegativeInt,
  spaces: Schema.Array(Schema.Struct({ space: Name, name: Words, count: NonNegativeInt })),
  /** "4 deals, 2 clients and 5 tasks". */
  what: Schema.String,
});
export type AvalonEngineManyHeld = typeof AvalonEngineManyHeld.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineManyRpcs = [
  Rpc.make("avalon.engine.many.options", {
    payload: AvalonEngineManyOptionsInput,
    success: AvalonEngineManyOptions,
    error,
  }),
  Rpc.make("avalon.engine.many.check", {
    payload: AvalonEngineManyCheckInput,
    success: AvalonEngineManyCheck,
    error,
  }),
  Rpc.make("avalon.engine.many.apply", {
    payload: AvalonEngineManyApplyInput,
    success: AvalonEngineManyApplied,
    error,
  }),
  Rpc.make("avalon.engine.many.undo", {
    payload: AvalonEngineManyUndoInput,
    success: AvalonEngineManyUndone,
    error,
  }),
  Rpc.make("avalon.engine.many.held", {
    payload: AvalonEngineManyHeldInput,
    success: AvalonEngineManyHeld,
    error,
  }),
] as const;

export const AVALON_ENGINE_MANY_RPC_SCOPES = {
  "avalon.engine.many.options": AuthAvalonChatScope,
  "avalon.engine.many.check": AuthAvalonChatScope,
  "avalon.engine.many.apply": AuthAvalonChatScope,
  "avalon.engine.many.undo": AuthAvalonChatScope,
  "avalon.engine.many.held": AuthAvalonChatScope,
} as const;
