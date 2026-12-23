import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinEngineDoable, KinEngineRow } from "./kinEngine.ts";

/**
 * One search over every Space's records, short-key resolution for old links and pushes, and
 * quick-add forms filled in from the page a person is on. Nothing here knows any kind by name.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineSearchInput = Schema.Struct({
  orgId: KinOrgId,
  text: Schema.String.check(Schema.isMaxLength(200)),
  space: Schema.optional(Name),
  /** Include records whose kind marks them done. Exact short-key matches still show. */
  includeDone: Schema.optional(Schema.Boolean),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  ),
});
export type KinEngineSearchInput = typeof KinEngineSearchInput.Type;

export const KinEngineSearchMatchBy = Schema.Literals(["key", "title", "words", "person"]);
export type KinEngineSearchMatchBy = typeof KinEngineSearchMatchBy.Type;

export const KinEngineSearchHit = Schema.Struct({
  id: RecordId,
  /** Short key shown beside the title: serial number, kept old key, or record id. */
  key: Schema.String,
  space: Name,
  spaceName: Words,
  kind: Name,
  kindLabel: Words,
  title: Schema.String,
  /** Plain excerpt from a field this reader may open, never from a hidden one. */
  snippet: Schema.optional(Schema.String),
  stage: Schema.optional(Words),
  done: Schema.optional(Schema.Boolean),
  late: Schema.optional(Schema.Boolean),
  matchBy: KinEngineSearchMatchBy,
  score: Schema.Number,
});
export type KinEngineSearchHit = typeof KinEngineSearchHit.Type;

export const KinEngineSearchResult = Schema.Struct({
  hits: Schema.Array(KinEngineSearchHit),
  more: Schema.Boolean,
});
export type KinEngineSearchResult = typeof KinEngineSearchResult.Type;

export const KinEngineQuickAddInput = Schema.Struct({
  orgId: KinOrgId,
  /** The Space the person is on, so its kinds come first. */
  space: Schema.optional(Name),
  /** The record the person is looking at, to pre-fill matching links they may open. */
  record: Schema.optional(RecordId),
  /** Only this kind's form. */
  kind: Schema.optional(Name),
  /** Instead of a new one's form, the form of this step of `record`, as that record begins it. */
  step: Schema.optional(Name),
});
export type KinEngineQuickAddInput = typeof KinEngineQuickAddInput.Type;

export const KinEngineQuickAddOption = Schema.Struct({
  space: Name,
  spaceName: Words,
  kind: Name,
  one: Words,
  many: Words,
  doable: KinEngineDoable,
  /** Titles of records filled in from the page the person is on. */
  prefilled: Schema.Array(Words),
  sameSpace: Schema.Boolean,
});
export type KinEngineQuickAddOption = typeof KinEngineQuickAddOption.Type;

export const KinEngineQuickAddResult = Schema.Struct({
  options: Schema.Array(KinEngineQuickAddOption),
  about: Schema.optional(KinEngineRow),
});
export type KinEngineQuickAddResult = typeof KinEngineQuickAddResult.Type;

export const KinEngineResolveKeyInput = Schema.Struct({
  orgId: KinOrgId,
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
});
export type KinEngineResolveKeyInput = typeof KinEngineResolveKeyInput.Type;

export const KinEngineResolvedKey = Schema.Struct({
  id: RecordId,
  key: Schema.String,
  space: Name,
  spaceName: Words,
  kind: Name,
  kindLabel: Words,
  title: Schema.String,
  rev: NonNegativeInt,
});
export type KinEngineResolvedKey = typeof KinEngineResolvedKey.Type;

export const KinEngineResolveKeyResult = Schema.Struct({
  found: Schema.NullOr(KinEngineResolvedKey),
});
export type KinEngineResolveKeyResult = typeof KinEngineResolveKeyResult.Type;

export const KinEngineSearchRpcs = [
  Rpc.make("kin.engine.search", {
    payload: KinEngineSearchInput,
    success: KinEngineSearchResult,
    error,
  }),
  Rpc.make("kin.engine.quickAdd", {
    payload: KinEngineQuickAddInput,
    success: KinEngineQuickAddResult,
    error,
  }),
  Rpc.make("kin.engine.resolveKey", {
    payload: KinEngineResolveKeyInput,
    success: KinEngineResolveKeyResult,
    error,
  }),
] as const;

export const KIN_ENGINE_SEARCH_RPC_SCOPES = {
  "kin.engine.search": AuthKinChatScope,
  "kin.engine.quickAdd": AuthKinChatScope,
  "kin.engine.resolveKey": AuthKinChatScope,
} as const;
