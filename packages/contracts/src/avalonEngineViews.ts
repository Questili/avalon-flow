import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonDay } from "./avalonMoney.ts";
import { AvalonEngineListBlock, AvalonEngineListCursor } from "./avalonEngine.ts";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const BlockId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const ViewId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

export const AvalonEngineViewMode = Schema.Literals(["rows", "board", "calendar", "table"]);
export type AvalonEngineViewMode = typeof AvalonEngineViewMode.Type;

/** One field filter on a Space list, enforced on the server through the viewer's SQL. */
export const AvalonEngineViewFilter = Schema.Struct({
  name: Name,
  /** Exact matches for choice, person, link, yesno, text, or null for blank. */
  is: Schema.optional(Schema.Array(Schema.NullOr(Schema.String)).check(Schema.isMaxLength(40))),
  /** Case-insensitive substring match for text fields. */
  contains: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))),
  /** Inclusive start day and exclusive end day ("YYYY-MM-DD") for date fields. */
  from: Schema.optional(AvalonDay),
  before: Schema.optional(AvalonDay),
  /** Inclusive range for numbers or money (money in minor units). */
  min: Schema.optional(Schema.Number),
  max: Schema.optional(Schema.Number),
  /** Optional currency code for money range filtering. */
  currency: Schema.optional(Currency),
  /** True keeps only blank values; false keeps only filled values. */
  blank: Schema.optional(Schema.Boolean),
});
export type AvalonEngineViewFilter = typeof AvalonEngineViewFilter.Type;

export const AvalonEngineViewSort = Schema.Struct({
  name: Name,
  down: Schema.Boolean,
});
export type AvalonEngineViewSort = typeof AvalonEngineViewSort.Type;

/** What a saved view remembers for a list. */
export const AvalonEngineViewSpec = Schema.Struct({
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(Schema.Array(AvalonEngineViewFilter).check(Schema.isMaxLength(12))),
  sort: Schema.optional(AvalonEngineViewSort),
  /** Absent uses the list default; null means ungrouped; a field name groups by that field. */
  group: Schema.optional(Schema.NullOr(Name)),
  view: Schema.optional(AvalonEngineViewMode),
});
export type AvalonEngineViewSpec = typeof AvalonEngineViewSpec.Type;

/** A saved view on one list, for one person or (when saved by an owner) for everyone. */
export const AvalonEngineSavedView = Schema.Struct({
  id: ViewId,
  name: AvalonTrimmedText.check(Schema.isMaxLength(60)),
  shared: Schema.Boolean,
  ownerId: Schema.String,
  ownerName: Schema.optional(Schema.String),
  spec: AvalonEngineViewSpec,
  canEdit: Schema.Boolean,
  updatedAt: NonNegativeInt,
});
export type AvalonEngineSavedView = typeof AvalonEngineSavedView.Type;

/** What the person last chose on this list, kept across visits. */
export const AvalonEngineViewChoice = Schema.Struct({
  viewId: Schema.optional(Schema.NullOr(ViewId)),
  view: Schema.optional(AvalonEngineViewMode),
  group: Schema.optional(Schema.NullOr(Name)),
  sort: Schema.optional(Schema.NullOr(AvalonEngineViewSort)),
});
export type AvalonEngineViewChoice = typeof AvalonEngineViewChoice.Type;

const Place = {
  orgId: AvalonOrgId,
  space: Name,
  screen: Name,
  record: Schema.optional(RecordId),
  block: BlockId,
};

export const AvalonEngineViewQueryInput = Schema.Struct({
  ...Place,
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  filters: Schema.optional(Schema.Array(AvalonEngineViewFilter).check(Schema.isMaxLength(12))),
  sort: Schema.optional(AvalonEngineViewSort),
  /** Absent uses the list default; null forces ungrouped; a field name groups by that field. */
  group: Schema.optional(Schema.NullOr(Name)),
  cursor: Schema.optional(AvalonEngineListCursor),
  size: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(200)),
  ),
});
export type AvalonEngineViewQueryInput = typeof AvalonEngineViewQueryInput.Type;

export const AvalonEngineViewQueryResult = Schema.Struct({
  block: AvalonEngineListBlock,
  /** Every view mode this viewer can switch to on this list, default first. */
  views: Schema.Array(AvalonEngineViewMode),
  /** Field a board groups by when board view is allowed. */
  boardBy: Schema.optional(Name),
  /** Date field a calendar places records on when calendar view is allowed. */
  calendarOn: Schema.optional(Name),
  /** Plural lowercase word for the kind ("tasks", "deals"), for "No … match." */
  many: AvalonTrimmedText,
});
export type AvalonEngineViewQueryResult = typeof AvalonEngineViewQueryResult.Type;

export const AvalonEngineViewsListInput = Schema.Struct(Place);
export type AvalonEngineViewsListInput = typeof AvalonEngineViewsListInput.Type;

export const AvalonEngineViewsState = Schema.Struct({
  views: Schema.Array(AvalonEngineViewMode),
  boardBy: Schema.optional(Name),
  calendarOn: Schema.optional(Name),
  many: AvalonTrimmedText,
  /** Owners may save, rename and remove views for everyone. */
  canShare: Schema.Boolean,
  saved: Schema.Array(AvalonEngineSavedView),
  kept: Schema.optional(AvalonEngineViewChoice),
});
export type AvalonEngineViewsState = typeof AvalonEngineViewsState.Type;

export const AvalonEngineViewSaveInput = Schema.Struct({
  ...Place,
  id: Schema.optional(ViewId),
  name: AvalonTrimmedText.check(Schema.isMaxLength(60)),
  shared: Schema.Boolean,
  spec: AvalonEngineViewSpec,
});
export type AvalonEngineViewSaveInput = typeof AvalonEngineViewSaveInput.Type;

export const AvalonEngineViewDeleteInput = Schema.Struct({
  ...Place,
  id: ViewId,
});
export type AvalonEngineViewDeleteInput = typeof AvalonEngineViewDeleteInput.Type;

export const AvalonEngineViewKeepInput = Schema.Struct({
  ...Place,
  choice: AvalonEngineViewChoice,
});
export type AvalonEngineViewKeepInput = typeof AvalonEngineViewKeepInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineViewRpcs = [
  Rpc.make("avalon.engine.views.query", {
    payload: AvalonEngineViewQueryInput,
    success: AvalonEngineViewQueryResult,
    error,
  }),
  Rpc.make("avalon.engine.views.list", {
    payload: AvalonEngineViewsListInput,
    success: AvalonEngineViewsState,
    error,
  }),
  Rpc.make("avalon.engine.views.save", {
    payload: AvalonEngineViewSaveInput,
    success: AvalonEngineSavedView,
    error,
  }),
  Rpc.make("avalon.engine.views.delete", {
    payload: AvalonEngineViewDeleteInput,
    success: Schema.Void,
    error,
  }),
  Rpc.make("avalon.engine.views.keep", {
    payload: AvalonEngineViewKeepInput,
    success: Schema.Void,
    error,
  }),
] as const;

export const AVALON_ENGINE_VIEW_RPC_SCOPES = {
  "avalon.engine.views.query": AuthAvalonChatScope,
  "avalon.engine.views.list": AuthAvalonChatScope,
  "avalon.engine.views.save": AuthAvalonChatScope,
  "avalon.engine.views.delete": AuthAvalonChatScope,
  "avalon.engine.views.keep": AuthAvalonChatScope,
} as const;

export const AVALON_ENGINE_VIEW_RPC_ACCESS = {
  "avalon.engine.views.query": "person",
  "avalon.engine.views.list": "person",
  "avalon.engine.views.save": "person",
  "avalon.engine.views.delete": "person",
  "avalon.engine.views.keep": "person",
} as const;

export const AVALON_ENGINE_VIEW_RPC_AGGREGATES = {
  "avalon.engine.views.query": "avalon-spaces",
  "avalon.engine.views.list": "avalon-spaces",
  "avalon.engine.views.save": "avalon-spaces",
  "avalon.engine.views.delete": "avalon-spaces",
  "avalon.engine.views.keep": "avalon-spaces",
} as const;
