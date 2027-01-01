import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonEngineDoable, AvalonEngineRow } from "./avalonEngine.ts";

/**
 * One search over every Space's records, short-key resolution for old links and pushes, and
 * quick-add forms filled in from the page a person is on. Nothing here knows any kind by name.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineSearchInput = Schema.Struct({
  orgId: AvalonOrgId,
  text: Schema.String.check(Schema.isMaxLength(200)),
  space: Schema.optional(Name),
  /** Include records whose kind marks them done. Exact short-key matches still show. */
  includeDone: Schema.optional(Schema.Boolean),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  ),
});
export type AvalonEngineSearchInput = typeof AvalonEngineSearchInput.Type;

export const AvalonEngineSearchMatchBy = Schema.Literals(["key", "title", "words", "person"]);
export type AvalonEngineSearchMatchBy = typeof AvalonEngineSearchMatchBy.Type;

export const AvalonEngineSearchHit = Schema.Struct({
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
  /** The day or moment a late one was due, on the company's clock, where that is what makes it late. */
  by: Schema.optional(Schema.String),
  matchBy: AvalonEngineSearchMatchBy,
  score: Schema.Number,
});
export type AvalonEngineSearchHit = typeof AvalonEngineSearchHit.Type;

export const AvalonEngineSearchResult = Schema.Struct({
  hits: Schema.Array(AvalonEngineSearchHit),
  more: Schema.Boolean,
});
export type AvalonEngineSearchResult = typeof AvalonEngineSearchResult.Type;

export const AvalonEngineQuickAddInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** The Space the person is on, so its kinds come first. */
  space: Schema.optional(Name),
  /** The record the person is looking at, to pre-fill matching links they may open. */
  record: Schema.optional(RecordId),
  /** Only this kind's form. */
  kind: Schema.optional(Name),
  /** Instead of a new one's form, the form of this step of `record`, as that record begins it. */
  step: Schema.optional(Name),
});
export type AvalonEngineQuickAddInput = typeof AvalonEngineQuickAddInput.Type;

export const AvalonEngineQuickAddOption = Schema.Struct({
  space: Name,
  spaceName: Words,
  kind: Name,
  one: Words,
  many: Words,
  doable: AvalonEngineDoable,
  /** Titles of records filled in from the page the person is on. */
  prefilled: Schema.Array(Words),
  sameSpace: Schema.Boolean,
});
export type AvalonEngineQuickAddOption = typeof AvalonEngineQuickAddOption.Type;

export const AvalonEngineQuickAddResult = Schema.Struct({
  options: Schema.Array(AvalonEngineQuickAddOption),
  about: Schema.optional(AvalonEngineRow),
});
export type AvalonEngineQuickAddResult = typeof AvalonEngineQuickAddResult.Type;

export const AvalonEngineResolveKeyInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
});
export type AvalonEngineResolveKeyInput = typeof AvalonEngineResolveKeyInput.Type;

export const AvalonEngineResolvedKey = Schema.Struct({
  id: RecordId,
  key: Schema.String,
  space: Name,
  spaceName: Words,
  kind: Name,
  kindLabel: Words,
  title: Schema.String,
  rev: NonNegativeInt,
});
export type AvalonEngineResolvedKey = typeof AvalonEngineResolvedKey.Type;

export const AvalonEngineResolveKeyResult = Schema.Struct({
  found: Schema.NullOr(AvalonEngineResolvedKey),
});
export type AvalonEngineResolveKeyResult = typeof AvalonEngineResolveKeyResult.Type;

export const AvalonEngineSearchRpcs = [
  Rpc.make("avalon.engine.search", {
    payload: AvalonEngineSearchInput,
    success: AvalonEngineSearchResult,
    error,
  }),
  Rpc.make("avalon.engine.quickAdd", {
    payload: AvalonEngineQuickAddInput,
    success: AvalonEngineQuickAddResult,
    error,
  }),
  Rpc.make("avalon.engine.resolveKey", {
    payload: AvalonEngineResolveKeyInput,
    success: AvalonEngineResolveKeyResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_SEARCH_RPC_SCOPES = {
  "avalon.engine.search": AuthAvalonChatScope,
  "avalon.engine.quickAdd": AuthAvalonChatScope,
  "avalon.engine.resolveKey": AuthAvalonChatScope,
} as const;
