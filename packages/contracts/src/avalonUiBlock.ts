import * as Schema from "effect/Schema";

import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChartCardState, AvalonChartUnit } from "./avalonChart.ts";
import { AvalonEmbed } from "./avalonEmbed.ts";

/**
 * An agent's interactive figure in a chat (`avalon_ui`): a flat, versioned, declarative program the
 * host compiles and binds per viewer. Only an `AvalonUiRef` is stored on the message; the program
 * stays on the host and Space rows are read for each viewer with their own rights. Nothing here
 * runs code: expressions are a bounded AST, and a write is a proposal a person confirms.
 */

// Every number bounds what a host decodes, stores and binds per viewer, and what a phone draws.
export const AVALON_UI_LIMITS = {
  bytes: 32 * 1024,
  nodes: 64,
  depth: 8,
  stateSlots: 24,
  datasets: 4,
  spaceBindings: 2,
  staticRows: 100,
  staticColumns: 12,
  staticCells: 600,
  liveRows: 50,
  formFields: 12,
  exprDepth: 8,
  exprNodes: 256,
  label: 120,
  cell: 512,
  options: 12,
  children: 24,
  tabs: 8,
} as const;

/** UI figures one message carries, inside `AVALON_MESSAGE_FIGURES_MAX`. */
export const AVALON_MESSAGE_UI_MAX = 2;

/** A name in a program: a node, state slot, dataset, column or Space field. */
export const AvalonUiId = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}$/));
export type AvalonUiId = typeof AvalonUiId.Type;
/** Names a program may not use, so no binding can reach an object's own machinery. */
export const AVALON_UI_RESERVED_NAMES: ReadonlySet<string> = new Set([
  "constructor",
  "prototype",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toString",
  "toLocaleString",
  "valueOf",
  "then",
]);
/** A state slot read by an expression or an action: `$state.<id>`. */
export const AvalonUiStateRef = Schema.String.check(
  Schema.isPattern(/^\$state\.[a-z][a-zA-Z0-9_]{0,39}$/),
);
export type AvalonUiStateRef = typeof AvalonUiStateRef.Type;
/** As `AvalonSpaceId` and a space part's id have it; kept here so chat contracts don't import Spaces. */
const AvalonUiSpaceName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));

const Label = AvalonTrimmedText.check(Schema.isMaxLength(AVALON_UI_LIMITS.label));
const CellText = Schema.String.check(Schema.isMaxLength(AVALON_UI_LIMITS.cell));
export const AvalonUiCell = Schema.Union([CellText, Schema.Finite, Schema.Boolean, Schema.Null]);
export type AvalonUiCell = typeof AvalonUiCell.Type;

export const AvalonUiStateSlot = Schema.Union([
  Schema.Struct({
    id: AvalonUiId,
    type: Schema.Literal("number"),
    initial: Schema.Finite,
    min: Schema.optional(Schema.Finite),
    max: Schema.optional(Schema.Finite),
  }),
  Schema.Struct({
    id: AvalonUiId,
    type: Schema.Literal("text"),
    initial: CellText,
    maxLength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AVALON_UI_LIMITS.cell })),
  }),
  Schema.Struct({ id: AvalonUiId, type: Schema.Literal("boolean"), initial: Schema.Boolean }),
  Schema.Struct({
    id: AvalonUiId,
    type: Schema.Literal("choice"),
    initial: Label,
    options: Schema.Array(Label).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.options),
    ),
  }),
]);
export type AvalonUiStateSlot = typeof AvalonUiStateSlot.Type;

export const AvalonUiDataset = Schema.Union([
  Schema.Struct({
    id: AvalonUiId,
    source: Schema.Literal("static"),
    columns: Schema.Array(AvalonUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.staticColumns),
    ),
    /** Positional: each row has one cell per column. */
    rows: Schema.Array(Schema.Array(AvalonUiCell)).check(
      Schema.isMaxLength(AVALON_UI_LIMITS.staticRows),
    ),
  }),
  Schema.Struct({
    id: AvalonUiId,
    source: Schema.Literal("space"),
    space: AvalonUiSpaceName,
    /** A data part of that space, as `space_read` names it. */
    part: AvalonUiSpaceName,
    /** The fields asked for; each viewer gets only those they may read. */
    fields: Schema.Array(AvalonUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.staticColumns),
    ),
    limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AVALON_UI_LIMITS.liveRows })),
  }),
]);
export type AvalonUiDataset = typeof AvalonUiDataset.Type;

/** A bounded expression: arithmetic, comparison, a choice, and counts over a dataset. */
export type AvalonUiExpr =
  | { readonly op: "literal"; readonly value: string | number | boolean | null }
  | { readonly op: "ref"; readonly ref: AvalonUiStateRef }
  | {
      readonly op: "add" | "sub" | "mul" | "div" | "min" | "max";
      readonly args: ReadonlyArray<AvalonUiExpr>;
    }
  | { readonly op: "round"; readonly arg: AvalonUiExpr; readonly digits?: number | undefined }
  | {
      readonly op: "eq" | "ne" | "lt" | "lte" | "gt" | "gte";
      readonly args: readonly [AvalonUiExpr, AvalonUiExpr];
    }
  | {
      readonly op: "if";
      readonly cond: AvalonUiExpr;
      readonly yes: AvalonUiExpr;
      readonly no: AvalonUiExpr;
    }
  | { readonly op: "count"; readonly data: AvalonUiId }
  | { readonly op: "sum" | "avg"; readonly data: AvalonUiId; readonly field: AvalonUiId };

const ExprRef = Schema.suspend((): Schema.Codec<AvalonUiExpr> => AvalonUiExpr);
export const AvalonUiExpr: Schema.Codec<AvalonUiExpr> = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("literal"),
    value: Schema.Union([CellText, Schema.Finite, Schema.Boolean, Schema.Null]),
  }),
  Schema.Struct({ op: Schema.Literal("ref"), ref: AvalonUiStateRef }),
  Schema.Struct({
    op: Schema.Literals(["add", "sub", "mul", "div", "min", "max"]),
    args: Schema.Array(ExprRef).check(Schema.isMinLength(2), Schema.isMaxLength(8)),
  }),
  Schema.Struct({
    op: Schema.Literal("round"),
    arg: ExprRef,
    digits: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
  }),
  Schema.Struct({
    op: Schema.Literals(["eq", "ne", "lt", "lte", "gt", "gte"]),
    args: Schema.Tuple([ExprRef, ExprRef]),
  }),
  Schema.Struct({ op: Schema.Literal("if"), cond: ExprRef, yes: ExprRef, no: ExprRef }),
  Schema.Struct({ op: Schema.Literal("count"), data: AvalonUiId }),
  Schema.Struct({ op: Schema.Literals(["sum", "avg"]), data: AvalonUiId, field: AvalonUiId }),
]);

/** The existing proposal RPC requires a selection and revision, even without a row. */
export const AVALON_UI_CREATE_TARGET = { selection: "new", revision: 0 } as const;

const SpaceFields = Schema.Array(Schema.Struct({ field: AvalonUiId, bind: AvalonUiId })).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(AVALON_UI_LIMITS.formFields),
);

/**
 * What a button or form does. `reply` is sent by the client as the person's own message through
 * `avalon.messages.send`; `spaceEdit` or `spaceCreate` is a proposal the host seals and the person confirms
 * (`avalon.ui.propose`, then `avalon.ui.confirm`). Nothing writes on a local interaction.
 */
export const AvalonUiAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("reply"),
    fields: Schema.Array(AvalonUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.formFields),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("spaceEdit"),
    /** A Space dataset of this program. */
    data: AvalonUiId,
    /** The text slot holding the chosen row's key. */
    selection: AvalonUiStateRef,
    fields: SpaceFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("spaceCreate"),
    data: AvalonUiId,
    fields: SpaceFields,
  }),
]);
export type AvalonUiAction = typeof AvalonUiAction.Type;

const Children = Schema.Array(AvalonUiId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(AVALON_UI_LIMITS.children),
);
export const AvalonUiNode = Schema.Union([
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("stack"),
    direction: Schema.optional(Schema.Literals(["vertical", "horizontal"])),
    children: Children,
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("grid"),
    columns: Schema.Literals([2, 3, 4]),
    children: Children,
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("metric"),
    label: Label,
    value: AvalonUiExpr,
    format: Schema.optional(AvalonChartUnit),
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("table"),
    data: AvalonUiId,
    columns: Schema.Array(Schema.Struct({ field: AvalonUiId, label: Label })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.staticColumns),
    ),
    sortable: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("filterBar"),
    data: AvalonUiId,
    filters: Schema.Array(
      Schema.Struct({ field: AvalonUiId, bind: AvalonUiId, label: Label }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(AVALON_UI_LIMITS.options)),
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("tabs"),
    /** A choice slot; each item's value is one of its options. */
    bind: AvalonUiId,
    items: Schema.Array(Schema.Struct({ value: Label, label: Label, child: AvalonUiId })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.tabs),
    ),
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("form"),
    fields: Schema.Array(Schema.Struct({ bind: AvalonUiId, label: Label })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_UI_LIMITS.formFields),
    ),
    submit: Schema.Struct({ label: Label, action: AvalonUiAction }),
  }),
  Schema.Struct({ id: AvalonUiId, kind: Schema.Literal("calculator"), children: Children }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("slider"),
    /** A number slot with both `min` and `max`. */
    bind: AvalonUiId,
    label: Label,
    step: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({ id: AvalonUiId, kind: Schema.Literal("chart"), chart: AvalonChartCardState }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("spaceView"),
    data: AvalonUiId,
    layout: Schema.Literals(["table", "list", "summary"]),
  }),
  Schema.Struct({
    id: AvalonUiId,
    kind: Schema.Literal("actionButton"),
    label: Label,
    action: AvalonUiAction,
  }),
]);
export type AvalonUiNode = typeof AvalonUiNode.Type;

export const AvalonUiTitle = Label;
/** What a reader that can't draw the figure sees instead, and what a push or list shows. */
export const AvalonUiFallback = AvalonTrimmedText.check(Schema.isMaxLength(AVALON_UI_LIMITS.cell));

export const AvalonUiProgram = Schema.Struct({
  v: Schema.Literal(1),
  title: AvalonUiTitle,
  fallback: AvalonUiFallback,
  root: AvalonUiId,
  state: Schema.Array(AvalonUiStateSlot).check(Schema.isMaxLength(AVALON_UI_LIMITS.stateSlots)),
  data: Schema.Array(AvalonUiDataset).check(Schema.isMaxLength(AVALON_UI_LIMITS.datasets)),
  nodes: Schema.Array(AvalonUiNode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AVALON_UI_LIMITS.nodes),
  ),
});
export type AvalonUiProgram = typeof AvalonUiProgram.Type;

export const AvalonUiFigureId = Schema.String.check(Schema.isPattern(/^f_[A-Za-z0-9_-]{10}$/));

/**
 * The only thing about a UI figure a message, a widget, a snapshot or a push carries: never the
 * program, and never a row read from a Space.
 */
export const AvalonUiRef = Schema.TaggedStruct("ui", {
  v: Schema.Literal(1),
  figureId: AvalonUiFigureId,
  title: AvalonUiTitle,
  fallback: AvalonUiFallback,
});
export type AvalonUiRef = typeof AvalonUiRef.Type;

/**
 * What a chat message's stored embeds hold: a doc's figures and UI references. Chat-only: a doc
 * stores `AvalonEmbed` and never gains a UI figure.
 */
export const AvalonMessageEmbed = Schema.Union([AvalonEmbed, AvalonUiRef]);
export type AvalonMessageEmbed = typeof AvalonMessageEmbed.Type;
export const isAvalonUiRef = (embed: AvalonMessageEmbed): embed is AvalonUiRef =>
  embed._tag === "ui";

/** A row as one viewer may see it: a Space row's key and revision only when it is one. */
export const AvalonUiRow = Schema.Struct({
  key: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  rev: Schema.optional(NonNegativeInt),
  cells: Schema.Array(AvalonUiCell),
  /** This viewer may propose a change to it. */
  editable: Schema.optional(Schema.Literal(true)),
});
export type AvalonUiRow = typeof AvalonUiRow.Type;

/**
 * A dataset as bound for one viewer. `unavailable` says nothing of why: deleted, restricted and
 * missing read the same, with no counts or keys.
 */
export const AvalonUiBoundData = Schema.Union([
  Schema.TaggedStruct("rows", {
    id: AvalonUiId,
    columns: Schema.Array(AvalonUiId),
    rows: Schema.Array(AvalonUiRow),
  }),
  Schema.TaggedStruct("unavailable", { id: AvalonUiId }),
]);
export type AvalonUiBoundData = typeof AvalonUiBoundData.Type;

/** `avalon.ui.subscribe`'s stream: the program without its Space bindings, and this viewer's data. */
export const AvalonUiSnapshot = Schema.Union([
  Schema.TaggedStruct("ready", {
    figureId: AvalonUiFigureId,
    /** Changes whenever what this viewer sees changes. */
    revision: Schema.String,
    title: AvalonUiTitle,
    fallback: AvalonUiFallback,
    root: AvalonUiId,
    state: Schema.Array(AvalonUiStateSlot),
    nodes: Schema.Array(AvalonUiNode),
    data: Schema.Array(AvalonUiBoundData),
  }),
  Schema.TaggedStruct("unavailable", { figureId: AvalonUiFigureId }),
]);
export type AvalonUiSnapshot = typeof AvalonUiSnapshot.Type;

/** One field a proposal changes, as its review shows it. */
export const AvalonUiChange = Schema.Struct({
  field: AvalonUiId,
  before: AvalonUiCell,
  after: AvalonUiCell,
});
export type AvalonUiChange = typeof AvalonUiChange.Type;

/** Exactly what a confirmed proposal writes, sealed by its hash. */
export const AvalonUiEditPayload = Schema.Struct({
  v: Schema.Literal(1),
  figureId: AvalonUiFigureId,
  actionId: AvalonUiId,
  /** The person who proposed it; no one else confirms it. */
  personId: Schema.String,
  chatId: Schema.String,
  messageId: Schema.String,
  clientRequestId: Schema.String.check(Schema.isMaxLength(120)),
  key: Schema.String.check(Schema.isMaxLength(80)),
  rev: NonNegativeInt,
  /** Absent on legacy reviews, which must be proposed again before execution. */
  schemaHash: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  values: Schema.Array(Schema.Struct({ field: AvalonUiId, value: AvalonUiCell })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AVALON_UI_LIMITS.formFields),
  ),
});
export type AvalonUiEditPayload = typeof AvalonUiEditPayload.Type;

/** A proposal's private review for its proposer: the record and each change. */
export const AvalonUiProposal = Schema.Struct({
  opId: Schema.String,
  payloadHash: Schema.String,
  payload: AvalonUiEditPayload,
  record: Schema.String,
  changes: Schema.Array(AvalonUiChange),
});
export type AvalonUiProposal = typeof AvalonUiProposal.Type;

export const AvalonUiConfirmResult = Schema.Union([
  Schema.TaggedStruct("done", { opId: Schema.String, key: Schema.String, rev: NonNegativeInt }),
  /** Already confirmed or cancelled: how it ended, never a second run. */
  Schema.TaggedStruct("settled", {
    opId: Schema.String,
    status: Schema.Literals(["ok", "refused", "error"]),
  }),
  Schema.TaggedStruct("pending", { opId: Schema.String }),
]);
export type AvalonUiConfirmResult = typeof AvalonUiConfirmResult.Type;
