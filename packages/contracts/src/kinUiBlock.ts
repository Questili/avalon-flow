import * as Schema from "effect/Schema";

import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChartCardState, KinChartUnit } from "./kinChart.ts";
import { KinEmbed } from "./kinEmbed.ts";

/**
 * An agent's interactive figure in a chat (`kin_ui`): a flat, versioned, declarative program the
 * host compiles and binds per viewer. Only a `KinUiRef` is stored on the message; the program
 * stays on the host and Space rows are read for each viewer with their own rights. Nothing here
 * runs code: expressions are a bounded AST, and a write is a proposal a person confirms.
 */

// Every number bounds what a host decodes, stores and binds per viewer, and what a phone draws.
export const KIN_UI_LIMITS = {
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

/** UI figures one message carries, inside `KIN_MESSAGE_FIGURES_MAX`. */
export const KIN_MESSAGE_UI_MAX = 2;

/** A name in a program: a node, state slot, dataset, column or Space field. */
export const KinUiId = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}$/));
export type KinUiId = typeof KinUiId.Type;
/** Names a program may not use, so no binding can reach an object's own machinery. */
export const KIN_UI_RESERVED_NAMES: ReadonlySet<string> = new Set([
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
export const KinUiStateRef = Schema.String.check(
  Schema.isPattern(/^\$state\.[a-z][a-zA-Z0-9_]{0,39}$/),
);
export type KinUiStateRef = typeof KinUiStateRef.Type;
/** As `KinSpaceId` and a space part's id have it; kept here so chat contracts don't import Spaces. */
const KinUiSpaceName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));

const Label = KinTrimmedText.check(Schema.isMaxLength(KIN_UI_LIMITS.label));
const CellText = Schema.String.check(Schema.isMaxLength(KIN_UI_LIMITS.cell));
export const KinUiCell = Schema.Union([CellText, Schema.Finite, Schema.Boolean, Schema.Null]);
export type KinUiCell = typeof KinUiCell.Type;

export const KinUiStateSlot = Schema.Union([
  Schema.Struct({
    id: KinUiId,
    type: Schema.Literal("number"),
    initial: Schema.Finite,
    min: Schema.optional(Schema.Finite),
    max: Schema.optional(Schema.Finite),
  }),
  Schema.Struct({
    id: KinUiId,
    type: Schema.Literal("text"),
    initial: CellText,
    maxLength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: KIN_UI_LIMITS.cell })),
  }),
  Schema.Struct({ id: KinUiId, type: Schema.Literal("boolean"), initial: Schema.Boolean }),
  Schema.Struct({
    id: KinUiId,
    type: Schema.Literal("choice"),
    initial: Label,
    options: Schema.Array(Label).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.options),
    ),
  }),
]);
export type KinUiStateSlot = typeof KinUiStateSlot.Type;

export const KinUiDataset = Schema.Union([
  Schema.Struct({
    id: KinUiId,
    source: Schema.Literal("static"),
    columns: Schema.Array(KinUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.staticColumns),
    ),
    /** Positional: each row has one cell per column. */
    rows: Schema.Array(Schema.Array(KinUiCell)).check(Schema.isMaxLength(KIN_UI_LIMITS.staticRows)),
  }),
  Schema.Struct({
    id: KinUiId,
    source: Schema.Literal("space"),
    space: KinUiSpaceName,
    /** A data part of that space, as `space_read` names it. */
    part: KinUiSpaceName,
    /** The fields asked for; each viewer gets only those they may read. */
    fields: Schema.Array(KinUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.staticColumns),
    ),
    limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: KIN_UI_LIMITS.liveRows })),
  }),
]);
export type KinUiDataset = typeof KinUiDataset.Type;

/** A bounded expression: arithmetic, comparison, a choice, and counts over a dataset. */
export type KinUiExpr =
  | { readonly op: "literal"; readonly value: string | number | boolean | null }
  | { readonly op: "ref"; readonly ref: KinUiStateRef }
  | {
      readonly op: "add" | "sub" | "mul" | "div" | "min" | "max";
      readonly args: ReadonlyArray<KinUiExpr>;
    }
  | { readonly op: "round"; readonly arg: KinUiExpr; readonly digits?: number | undefined }
  | {
      readonly op: "eq" | "ne" | "lt" | "lte" | "gt" | "gte";
      readonly args: readonly [KinUiExpr, KinUiExpr];
    }
  | {
      readonly op: "if";
      readonly cond: KinUiExpr;
      readonly yes: KinUiExpr;
      readonly no: KinUiExpr;
    }
  | { readonly op: "count"; readonly data: KinUiId }
  | { readonly op: "sum" | "avg"; readonly data: KinUiId; readonly field: KinUiId };

const ExprRef = Schema.suspend((): Schema.Codec<KinUiExpr> => KinUiExpr);
export const KinUiExpr: Schema.Codec<KinUiExpr> = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("literal"),
    value: Schema.Union([CellText, Schema.Finite, Schema.Boolean, Schema.Null]),
  }),
  Schema.Struct({ op: Schema.Literal("ref"), ref: KinUiStateRef }),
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
  Schema.Struct({ op: Schema.Literal("count"), data: KinUiId }),
  Schema.Struct({ op: Schema.Literals(["sum", "avg"]), data: KinUiId, field: KinUiId }),
]);

/** The existing proposal RPC requires a selection and revision, even without a row. */
export const KIN_UI_CREATE_TARGET = { selection: "new", revision: 0 } as const;

const SpaceFields = Schema.Array(Schema.Struct({ field: KinUiId, bind: KinUiId })).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(KIN_UI_LIMITS.formFields),
);

/**
 * What a button or form does. `reply` is sent by the client as the person's own message through
 * `kin.messages.send`; `spaceEdit` or `spaceCreate` is a proposal the host seals and the person confirms
 * (`kin.ui.propose`, then `kin.ui.confirm`). Nothing writes on a local interaction.
 */
export const KinUiAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("reply"),
    fields: Schema.Array(KinUiId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.formFields),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("spaceEdit"),
    /** A Space dataset of this program. */
    data: KinUiId,
    /** The text slot holding the chosen row's key. */
    selection: KinUiStateRef,
    fields: SpaceFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("spaceCreate"),
    data: KinUiId,
    fields: SpaceFields,
  }),
]);
export type KinUiAction = typeof KinUiAction.Type;

const Children = Schema.Array(KinUiId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(KIN_UI_LIMITS.children),
);
export const KinUiNode = Schema.Union([
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("stack"),
    direction: Schema.optional(Schema.Literals(["vertical", "horizontal"])),
    children: Children,
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("grid"),
    columns: Schema.Literals([2, 3, 4]),
    children: Children,
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("metric"),
    label: Label,
    value: KinUiExpr,
    format: Schema.optional(KinChartUnit),
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("table"),
    data: KinUiId,
    columns: Schema.Array(Schema.Struct({ field: KinUiId, label: Label })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.staticColumns),
    ),
    sortable: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("filterBar"),
    data: KinUiId,
    filters: Schema.Array(Schema.Struct({ field: KinUiId, bind: KinUiId, label: Label })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.options),
    ),
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("tabs"),
    /** A choice slot; each item's value is one of its options. */
    bind: KinUiId,
    items: Schema.Array(Schema.Struct({ value: Label, label: Label, child: KinUiId })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.tabs),
    ),
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("form"),
    fields: Schema.Array(Schema.Struct({ bind: KinUiId, label: Label })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(KIN_UI_LIMITS.formFields),
    ),
    submit: Schema.Struct({ label: Label, action: KinUiAction }),
  }),
  Schema.Struct({ id: KinUiId, kind: Schema.Literal("calculator"), children: Children }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("slider"),
    /** A number slot with both `min` and `max`. */
    bind: KinUiId,
    label: Label,
    step: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({ id: KinUiId, kind: Schema.Literal("chart"), chart: KinChartCardState }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("spaceView"),
    data: KinUiId,
    layout: Schema.Literals(["table", "list", "summary"]),
  }),
  Schema.Struct({
    id: KinUiId,
    kind: Schema.Literal("actionButton"),
    label: Label,
    action: KinUiAction,
  }),
]);
export type KinUiNode = typeof KinUiNode.Type;

export const KinUiTitle = Label;
/** What a reader that can't draw the figure sees instead, and what a push or list shows. */
export const KinUiFallback = KinTrimmedText.check(Schema.isMaxLength(KIN_UI_LIMITS.cell));

export const KinUiProgram = Schema.Struct({
  v: Schema.Literal(1),
  title: KinUiTitle,
  fallback: KinUiFallback,
  root: KinUiId,
  state: Schema.Array(KinUiStateSlot).check(Schema.isMaxLength(KIN_UI_LIMITS.stateSlots)),
  data: Schema.Array(KinUiDataset).check(Schema.isMaxLength(KIN_UI_LIMITS.datasets)),
  nodes: Schema.Array(KinUiNode).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(KIN_UI_LIMITS.nodes),
  ),
});
export type KinUiProgram = typeof KinUiProgram.Type;

export const KinUiFigureId = Schema.String.check(Schema.isPattern(/^f_[A-Za-z0-9_-]{10}$/));

/**
 * The only thing about a UI figure a message, a widget, a snapshot or a push carries: never the
 * program, and never a row read from a Space.
 */
export const KinUiRef = Schema.TaggedStruct("ui", {
  v: Schema.Literal(1),
  figureId: KinUiFigureId,
  title: KinUiTitle,
  fallback: KinUiFallback,
});
export type KinUiRef = typeof KinUiRef.Type;

/**
 * What a chat message's stored embeds hold: a doc's figures and UI references. Chat-only: a doc
 * stores `KinEmbed` and never gains a UI figure.
 */
export const KinMessageEmbed = Schema.Union([KinEmbed, KinUiRef]);
export type KinMessageEmbed = typeof KinMessageEmbed.Type;
export const isKinUiRef = (embed: KinMessageEmbed): embed is KinUiRef => embed._tag === "ui";

/** A row as one viewer may see it: a Space row's key and revision only when it is one. */
export const KinUiRow = Schema.Struct({
  key: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  rev: Schema.optional(NonNegativeInt),
  cells: Schema.Array(KinUiCell),
  /** This viewer may propose a change to it. */
  editable: Schema.optional(Schema.Literal(true)),
});
export type KinUiRow = typeof KinUiRow.Type;

/**
 * A dataset as bound for one viewer. `unavailable` says nothing of why: deleted, restricted and
 * missing read the same, with no counts or keys.
 */
export const KinUiBoundData = Schema.Union([
  Schema.TaggedStruct("rows", {
    id: KinUiId,
    columns: Schema.Array(KinUiId),
    rows: Schema.Array(KinUiRow),
  }),
  Schema.TaggedStruct("unavailable", { id: KinUiId }),
]);
export type KinUiBoundData = typeof KinUiBoundData.Type;

/** `kin.ui.subscribe`'s stream: the program without its Space bindings, and this viewer's data. */
export const KinUiSnapshot = Schema.Union([
  Schema.TaggedStruct("ready", {
    figureId: KinUiFigureId,
    /** Changes whenever what this viewer sees changes. */
    revision: Schema.String,
    title: KinUiTitle,
    fallback: KinUiFallback,
    root: KinUiId,
    state: Schema.Array(KinUiStateSlot),
    nodes: Schema.Array(KinUiNode),
    data: Schema.Array(KinUiBoundData),
  }),
  Schema.TaggedStruct("unavailable", { figureId: KinUiFigureId }),
]);
export type KinUiSnapshot = typeof KinUiSnapshot.Type;

/** One field a proposal changes, as its review shows it. */
export const KinUiChange = Schema.Struct({
  field: KinUiId,
  before: KinUiCell,
  after: KinUiCell,
});
export type KinUiChange = typeof KinUiChange.Type;

/** Exactly what a confirmed proposal writes, sealed by its hash. */
export const KinUiEditPayload = Schema.Struct({
  v: Schema.Literal(1),
  figureId: KinUiFigureId,
  actionId: KinUiId,
  /** The person who proposed it; no one else confirms it. */
  personId: Schema.String,
  chatId: Schema.String,
  messageId: Schema.String,
  clientRequestId: Schema.String.check(Schema.isMaxLength(120)),
  key: Schema.String.check(Schema.isMaxLength(80)),
  rev: NonNegativeInt,
  /** Absent on legacy reviews, which must be proposed again before execution. */
  schemaHash: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  values: Schema.Array(Schema.Struct({ field: KinUiId, value: KinUiCell })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(KIN_UI_LIMITS.formFields),
  ),
});
export type KinUiEditPayload = typeof KinUiEditPayload.Type;

/** A proposal's private review for its proposer: the record and each change. */
export const KinUiProposal = Schema.Struct({
  opId: Schema.String,
  payloadHash: Schema.String,
  payload: KinUiEditPayload,
  record: Schema.String,
  changes: Schema.Array(KinUiChange),
});
export type KinUiProposal = typeof KinUiProposal.Type;

export const KinUiConfirmResult = Schema.Union([
  Schema.TaggedStruct("done", { opId: Schema.String, key: Schema.String, rev: NonNegativeInt }),
  /** Already confirmed or cancelled: how it ended, never a second run. */
  Schema.TaggedStruct("settled", {
    opId: Schema.String,
    status: Schema.Literals(["ok", "refused", "error"]),
  }),
  Schema.TaggedStruct("pending", { opId: Schema.String }),
]);
export type KinUiConfirmResult = typeof KinUiConfirmResult.Type;
