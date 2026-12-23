import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinDay } from "./kinMoney.ts";
import { KinEngineListBlock } from "./kinEngine.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const BlockId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const ViewId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

export const KinEngineViewMode = Schema.Literals(["rows", "board", "calendar", "table"]);
export type KinEngineViewMode = typeof KinEngineViewMode.Type;

/** One field filter on a Space list, enforced on the server through the viewer's SQL. */
export const KinEngineViewFilter = Schema.Struct({
  name: Name,
  /** Exact matches for choice, person, link, yesno, text, or null for blank. */
  is: Schema.optional(Schema.Array(Schema.NullOr(Schema.String)).check(Schema.isMaxLength(40))),
  /** Case-insensitive substring match for text fields. */
  contains: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))),
  /** Inclusive start day and exclusive end day ("YYYY-MM-DD") for date fields. */
  from: Schema.optional(KinDay),
  before: Schema.optional(KinDay),
  /** Inclusive range for numbers or money (money in minor units). */
  min: Schema.optional(Schema.Number),
  max: Schema.optional(Schema.Number),
  /** Optional currency code for money range filtering. */
  currency: Schema.optional(Currency),
  /** True keeps only blank values; false keeps only filled values. */
  blank: Schema.optional(Schema.Boolean),
});
export type KinEngineViewFilter = typeof KinEngineViewFilter.Type;

export const KinEngineViewSort = Schema.Struct({
  name: Name,
  down: Schema.Boolean,
});
export type KinEngineViewSort = typeof KinEngineViewSort.Type;

/** What a saved view remembers for a list. */
export const KinEngineViewSpec = Schema.Struct({
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(Schema.Array(KinEngineViewFilter).check(Schema.isMaxLength(12))),
  sort: Schema.optional(KinEngineViewSort),
  /** Absent uses the list default; null means ungrouped; a field name groups by that field. */
  group: Schema.optional(Schema.NullOr(Name)),
  view: Schema.optional(KinEngineViewMode),
});
export type KinEngineViewSpec = typeof KinEngineViewSpec.Type;

/** A saved view on one list, for one person or (when saved by an owner) for everyone. */
export const KinEngineSavedView = Schema.Struct({
  id: ViewId,
  name: KinTrimmedText.check(Schema.isMaxLength(60)),
  shared: Schema.Boolean,
  ownerId: Schema.String,
  ownerName: Schema.optional(Schema.String),
  spec: KinEngineViewSpec,
  canEdit: Schema.Boolean,
  updatedAt: NonNegativeInt,
});
export type KinEngineSavedView = typeof KinEngineSavedView.Type;

/** What the person last chose on this list, kept across visits. */
export const KinEngineViewChoice = Schema.Struct({
  viewId: Schema.optional(Schema.NullOr(ViewId)),
  view: Schema.optional(KinEngineViewMode),
  group: Schema.optional(Schema.NullOr(Name)),
  sort: Schema.optional(Schema.NullOr(KinEngineViewSort)),
});
export type KinEngineViewChoice = typeof KinEngineViewChoice.Type;

const Place = {
  orgId: KinOrgId,
  space: Name,
  screen: Name,
  record: Schema.optional(RecordId),
  block: BlockId,
};

export const KinEngineViewQueryInput = Schema.Struct({
  ...Place,
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(Schema.Array(KinEngineViewFilter).check(Schema.isMaxLength(12))),
  sort: Schema.optional(KinEngineViewSort),
  /** Absent uses the list default; null forces ungrouped; a field name groups by that field. */
  group: Schema.optional(Schema.NullOr(Name)),
  cursor: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
  size: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(200)),
  ),
});
export type KinEngineViewQueryInput = typeof KinEngineViewQueryInput.Type;

export const KinEngineViewQueryResult = Schema.Struct({
  block: KinEngineListBlock,
  /** Every view mode this viewer can switch to on this list, default first. */
  views: Schema.Array(KinEngineViewMode),
  /** Field a board groups by when board view is allowed. */
  boardBy: Schema.optional(Name),
  /** Date field a calendar places records on when calendar view is allowed. */
  calendarOn: Schema.optional(Name),
  /** Plural lowercase word for the kind ("tasks", "deals"), for "No … match." */
  many: KinTrimmedText,
});
export type KinEngineViewQueryResult = typeof KinEngineViewQueryResult.Type;

export const KinEngineViewsListInput = Schema.Struct(Place);
export type KinEngineViewsListInput = typeof KinEngineViewsListInput.Type;

export const KinEngineViewsState = Schema.Struct({
  views: Schema.Array(KinEngineViewMode),
  boardBy: Schema.optional(Name),
  calendarOn: Schema.optional(Name),
  many: KinTrimmedText,
  /** Owners may save, rename and remove views for everyone. */
  canShare: Schema.Boolean,
  saved: Schema.Array(KinEngineSavedView),
  kept: Schema.optional(KinEngineViewChoice),
});
export type KinEngineViewsState = typeof KinEngineViewsState.Type;

export const KinEngineViewSaveInput = Schema.Struct({
  ...Place,
  id: Schema.optional(ViewId),
  name: KinTrimmedText.check(Schema.isMaxLength(60)),
  shared: Schema.Boolean,
  spec: KinEngineViewSpec,
});
export type KinEngineViewSaveInput = typeof KinEngineViewSaveInput.Type;

export const KinEngineViewDeleteInput = Schema.Struct({
  ...Place,
  id: ViewId,
});
export type KinEngineViewDeleteInput = typeof KinEngineViewDeleteInput.Type;

export const KinEngineViewKeepInput = Schema.Struct({
  ...Place,
  choice: KinEngineViewChoice,
});
export type KinEngineViewKeepInput = typeof KinEngineViewKeepInput.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineViewRpcs = [
  Rpc.make("kin.engine.views.query", {
    payload: KinEngineViewQueryInput,
    success: KinEngineViewQueryResult,
    error,
  }),
  Rpc.make("kin.engine.views.list", {
    payload: KinEngineViewsListInput,
    success: KinEngineViewsState,
    error,
  }),
  Rpc.make("kin.engine.views.save", {
    payload: KinEngineViewSaveInput,
    success: KinEngineSavedView,
    error,
  }),
  Rpc.make("kin.engine.views.delete", {
    payload: KinEngineViewDeleteInput,
    success: Schema.Void,
    error,
  }),
  Rpc.make("kin.engine.views.keep", {
    payload: KinEngineViewKeepInput,
    success: Schema.Void,
    error,
  }),
] as const;

export const KIN_ENGINE_VIEW_RPC_SCOPES = {
  "kin.engine.views.query": AuthKinChatScope,
  "kin.engine.views.list": AuthKinChatScope,
  "kin.engine.views.save": AuthKinChatScope,
  "kin.engine.views.delete": AuthKinChatScope,
  "kin.engine.views.keep": AuthKinChatScope,
} as const;

export const KIN_ENGINE_VIEW_RPC_ACCESS = {
  "kin.engine.views.query": "person",
  "kin.engine.views.list": "person",
  "kin.engine.views.save": "person",
  "kin.engine.views.delete": "person",
  "kin.engine.views.keep": "person",
} as const;

export const KIN_ENGINE_VIEW_RPC_AGGREGATES = {
  "kin.engine.views.query": "kin-spaces",
  "kin.engine.views.list": "kin-spaces",
  "kin.engine.views.save": "kin-spaces",
  "kin.engine.views.delete": "kin-spaces",
  "kin.engine.views.keep": "kin-spaces",
} as const;
