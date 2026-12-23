import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinEngineDoable, KinEngineSentField, KinEngineSentFields } from "./kinEngine.ts";
import { KinEngineViewFilter } from "./kinEngineViews.ts";
import { KinRequestId } from "./kinSchemas.ts";

/**
 * One change to many records at once: looked at first, then saved in one step or not at all, and
 * taken back by one Undo. Each record goes through the same rules and rights as a change on its own.
 */

/** The rules of every record are asked at once, holding the company's records meanwhile. */
export const KIN_ENGINE_MANY_MAX = 5_000;

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const PersonId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Words = KinTrimmedText;
const Ids = Schema.Array(RecordId).check(Schema.isMaxLength(KIN_ENGINE_MANY_MAX));

export const KinEngineManyPick = Schema.Union([
  /** Everything a list holds as its reader narrowed it, on screen or not. */
  Schema.TaggedStruct("list", {
    space: Name,
    screen: Name,
    block: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    record: Schema.optional(RecordId),
    search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
    filters: Schema.optional(Schema.Array(KinEngineViewFilter).check(Schema.isMaxLength(12))),
    /** All but these. */
    without: Schema.optional(Ids),
  }),
  /** These, all of one kind. */
  Schema.TaggedStruct("some", { ids: Ids.check(Schema.isMinLength(1)) }),
  /** Every unfinished record this person looks after, in any Space the asker can open. */
  Schema.TaggedStruct("person", { person: PersonId }),
]);
export type KinEngineManyPick = typeof KinEngineManyPick.Type;

export const KinEngineManyChange = Schema.Union([
  /** One field, the same on each. */
  Schema.TaggedStruct("set", { with: KinEngineSentFields }),
  /** One field, and what it is on each: marks for a class, typed down the list. Goes with `some`. */
  Schema.TaggedStruct("column", {
    field: Name,
    values: Schema.Array(Schema.Struct({ id: RecordId, value: KinEngineSentField })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_ENGINE_MANY_MAX),
    ),
  }),
  Schema.TaggedStruct("move", { by: Name, with: Schema.optional(KinEngineSentFields) }),
  Schema.TaggedStruct("remove", {}),
  /** Someone else looks after them from now on. Only for what a person looks after. */
  Schema.TaggedStruct("give", { to: PersonId }),
]);
export type KinEngineManyChange = typeof KinEngineManyChange.Type;

const Pick = { orgId: KinOrgId, pick: KinEngineManyPick };

export const KinEngineManyOptionsInput = Schema.Struct(Pick);
export type KinEngineManyOptionsInput = typeof KinEngineManyOptionsInput.Type;
export const KinEngineManyOptions = Schema.Struct({
  count: NonNegativeInt,
  one: Words,
  many: Words,
  /** What this person may do to records of this kind: "edit" asks every field they may change. */
  can: Schema.Array(KinEngineDoable),
});
export type KinEngineManyOptions = typeof KinEngineManyOptions.Type;

export const KinEngineManyCheckInput = Schema.Struct({ ...Pick, change: KinEngineManyChange });
export type KinEngineManyCheckInput = typeof KinEngineManyCheckInput.Type;

/** Records that stay as they are for the same reason. */
export const KinEngineManyStay = Schema.Struct({
  say: Words,
  count: NonNegativeInt,
  /** The first of them. `count` says how many there are. */
  records: Schema.Array(Schema.Struct({ id: RecordId, kind: Name, title: Schema.String })),
});
export type KinEngineManyStay = typeof KinEngineManyStay.Type;

export const KinEngineManyCheck = Schema.Struct({
  /** How many were chosen. */
  count: NonNegativeInt,
  changes: NonNegativeInt,
  /** Already as asked, so nothing is written for them. */
  same: NonNegativeInt,
  stays: Schema.Array(KinEngineManyStay),
  /** "3 deals and 2 tasks": what would change, in the words of their Spaces. */
  what: Schema.String,
  /** Whether one Undo takes it back, and why not. */
  undo: Schema.Struct({ can: Schema.Boolean, why: Schema.optional(Words) }),
  /** What else to know first. */
  notices: Schema.Array(Words),
  /** Send it back to save exactly this. */
  fingerprint: Schema.String,
});
export type KinEngineManyCheck = typeof KinEngineManyCheck.Type;

export const KinEngineManyApplyInput = Schema.Struct({
  ...KinEngineManyCheckInput.fields,
  requestId: KinRequestId,
  fingerprint: Schema.String,
});
export type KinEngineManyApplyInput = typeof KinEngineManyApplyInput.Type;
export const KinEngineManyApplied = Schema.Struct({
  batch: Schema.String,
  seq: NonNegativeInt,
  changes: NonNegativeInt,
  undo: Schema.Boolean,
});
export type KinEngineManyApplied = typeof KinEngineManyApplied.Type;

export const KinEngineManyUndoInput = Schema.Struct({ orgId: KinOrgId, batch: Schema.String });
export type KinEngineManyUndoInput = typeof KinEngineManyUndoInput.Type;
export const KinEngineManyUndone = Schema.Struct({
  /** How many went back. */
  changes: NonNegativeInt,
  /** The ones somebody changed since, or a rule now keeps as they are. */
  stays: Schema.Array(KinEngineManyStay),
});
export type KinEngineManyUndone = typeof KinEngineManyUndone.Type;

export const KinEngineManyHeldInput = Schema.Struct({ orgId: KinOrgId, person: PersonId });
export type KinEngineManyHeldInput = typeof KinEngineManyHeldInput.Type;
/** What someone looks after that isn't finished, as far as the asker can see. */
export const KinEngineManyHeld = Schema.Struct({
  count: NonNegativeInt,
  spaces: Schema.Array(Schema.Struct({ space: Name, name: Words, count: NonNegativeInt })),
  /** "4 deals, 2 clients and 5 tasks". */
  what: Schema.String,
});
export type KinEngineManyHeld = typeof KinEngineManyHeld.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineManyRpcs = [
  Rpc.make("kin.engine.many.options", {
    payload: KinEngineManyOptionsInput,
    success: KinEngineManyOptions,
    error,
  }),
  Rpc.make("kin.engine.many.check", {
    payload: KinEngineManyCheckInput,
    success: KinEngineManyCheck,
    error,
  }),
  Rpc.make("kin.engine.many.apply", {
    payload: KinEngineManyApplyInput,
    success: KinEngineManyApplied,
    error,
  }),
  Rpc.make("kin.engine.many.undo", {
    payload: KinEngineManyUndoInput,
    success: KinEngineManyUndone,
    error,
  }),
  Rpc.make("kin.engine.many.held", {
    payload: KinEngineManyHeldInput,
    success: KinEngineManyHeld,
    error,
  }),
] as const;

export const KIN_ENGINE_MANY_RPC_SCOPES = {
  "kin.engine.many.options": AuthKinChatScope,
  "kin.engine.many.check": AuthKinChatScope,
  "kin.engine.many.apply": AuthKinChatScope,
  "kin.engine.many.undo": AuthKinChatScope,
  "kin.engine.many.held": AuthKinChatScope,
} as const;
