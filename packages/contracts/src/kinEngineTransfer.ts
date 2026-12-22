import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import {
  KIN_IMPORT_MAX_COLUMNS,
  KIN_IMPORT_MAX_FILE_BYTES,
  KIN_IMPORT_MAX_ROWS,
  KinImportDateFormat,
  KinImportUpload,
} from "./kinImport.ts";
import { KinCurrency } from "./kinMoney.ts";
import { KinRequestId } from "./kinSchemas.ts";

/**
 * Importing CSV or spreadsheet pastes into any Space kind, undoing a batch, and exporting any
 * visible list or whole Space to CSV. Every field, match and rule comes from the Space definition.
 */

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const BlockId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/));
const Text = Schema.String.check(Schema.isMaxLength(200));
const CellEdit = Schema.String.check(Schema.isMaxLength(4_000));
const BatchId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/));
const RowKey = Schema.String.check(Schema.isPattern(/^[1-9]\d{0,5}$/));

const TransferTarget = Schema.Union([
  Schema.Literal("skip"),
  Schema.Literal("currency"),
  Schema.Literal("stage"),
  Name,
]);

export const KinEngineTransferSource = Schema.Union([
  Schema.TaggedStruct("file", {
    name: Text,
    data: Schema.String.check(Schema.isMaxLength(Math.ceil(KIN_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4)),
  }),
  Schema.TaggedStruct("upload", {
    name: Text,
    upload: KinImportUpload,
  }),
  Schema.TaggedStruct("paste", {
    text: Schema.String.check(Schema.isMaxLength(KIN_IMPORT_MAX_FILE_BYTES)),
  }),
]);
export type KinEngineTransferSource = typeof KinEngineTransferSource.Type;

export const KinEngineTransferMapping = Schema.Struct({
  columns: Schema.Array(TransferTarget).check(Schema.isMaxLength(KIN_IMPORT_MAX_COLUMNS)),
  currency: Schema.optional(KinCurrency),
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(KinImportDateFormat),
});
export type KinEngineTransferMapping = typeof KinEngineTransferMapping.Type;

export const KinEngineTransferField = Schema.Struct({
  name: TransferTarget,
  label: Words,
  kind: Schema.Literals([
    "text",
    "texts",
    "number",
    "money",
    "date",
    "datetime",
    "choice",
    "person",
    "people",
    "link",
    "links",
    "yesno",
    "currency",
    "stage",
  ]),
  need: Schema.Boolean,
  hasStart: Schema.Boolean,
  choices: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, label: Words }))),
  linkKind: Schema.optional(Name),
});
export type KinEngineTransferField = typeof KinEngineTransferField.Type;

export const KinEngineTransferColumn = Schema.Struct({
  index: NonNegativeInt,
  header: Schema.String,
  sample: Schema.String,
  target: TransferTarget,
  guessed: Schema.Boolean,
});
export type KinEngineTransferColumn = typeof KinEngineTransferColumn.Type;

export const KinEngineTransferRowProblem = Schema.Struct({
  /** 1-based data row number. */
  row: NonNegativeInt,
  /** 1-based line number in the CSV or paste. */
  line: NonNegativeInt,
  field: Schema.optional(TransferTarget),
  fieldLabel: Schema.optional(Words),
  value: Schema.String,
  say: Words,
  /** Valid choices or nearest names when helpful. */
  fits: Schema.optional(Schema.Array(Schema.String)),
});
export type KinEngineTransferRowProblem = typeof KinEngineTransferRowProblem.Type;

export const KinEngineTransferLinkAsk = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  field: Name,
  fieldLabel: Words,
  typed: Schema.String,
  candidates: Schema.Array(Schema.Struct({ id: RecordId, title: Schema.String })),
});
export type KinEngineTransferLinkAsk = typeof KinEngineTransferLinkAsk.Type;

export const KinEngineTransferLookAlike = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  reason: Words,
  incoming: Schema.String,
  existing: Schema.Array(
    Schema.Struct({
      id: RecordId,
      title: Schema.String,
      detail: Schema.optional(Schema.String),
    }),
  ),
  /** True when the kind's unique rule forbids adding an exact duplicate unless edited or skipped. */
  uniqueBlock: Schema.Boolean,
});
export type KinEngineTransferLookAlike = typeof KinEngineTransferLookAlike.Type;

export const KinEngineTransferPreviewRow = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  status: Schema.Literals(["ok", "problem", "ask", "skipped"]),
  values: Schema.Record(Schema.String, Schema.String),
});
export type KinEngineTransferPreviewRow = typeof KinEngineTransferPreviewRow.Type;

const EditsMap = Schema.Record(
  RowKey,
  Schema.Record(Schema.String, CellEdit).check(Schema.isMaxProperties(KIN_IMPORT_MAX_COLUMNS)),
).check(Schema.isMaxProperties(KIN_IMPORT_MAX_ROWS));
const LinksMap = Schema.Record(
  RowKey,
  Schema.Record(Name, RecordId).check(Schema.isMaxProperties(40)),
).check(Schema.isMaxProperties(KIN_IMPORT_MAX_ROWS));
const LookAlikesMap = Schema.Record(RowKey, Schema.Literals(["add", "skip"])).check(
  Schema.isMaxProperties(KIN_IMPORT_MAX_ROWS),
);
const SkipRows = Schema.Array(NonNegativeInt).check(Schema.isMaxLength(KIN_IMPORT_MAX_ROWS));

export const KinEngineTransferCheckInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Name,
  source: KinEngineTransferSource,
  mapping: Schema.optional(KinEngineTransferMapping),
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(SkipRows),
  links: Schema.optional(LinksMap),
  lookAlikes: Schema.optional(LookAlikesMap),
});
export type KinEngineTransferCheckInput = typeof KinEngineTransferCheckInput.Type;

export const KinEngineTransferCheck = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  rows: NonNegativeInt,
  upload: Schema.optional(KinImportUpload),
  fields: Schema.Array(KinEngineTransferField),
  columns: Schema.Array(KinEngineTransferColumn),
  mapping: KinEngineTransferMapping,
  ready: Schema.Boolean,
  willAdd: NonNegativeInt,
  skippedCount: NonNegativeInt,
  asks: Schema.Struct({
    dateFormat: Schema.optional(Schema.Boolean),
    dateExamples: Schema.optional(Schema.Array(Schema.String)),
    currency: Schema.optional(Schema.Boolean),
    decimalMark: Schema.optional(Schema.Boolean),
    links: Schema.Array(KinEngineTransferLinkAsk),
    lookAlikes: Schema.Array(KinEngineTransferLookAlike),
  }),
  problems: Schema.Array(KinEngineTransferRowProblem),
  moreProblems: NonNegativeInt,
  preview: Schema.Array(KinEngineTransferPreviewRow),
  fingerprint: Schema.String,
});
export type KinEngineTransferCheck = typeof KinEngineTransferCheck.Type;

export const KinEngineTransferApplyInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Name,
  batch: BatchId,
  fingerprint: Schema.String,
  requestId: KinRequestId,
  source: KinEngineTransferSource,
  mapping: KinEngineTransferMapping,
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(SkipRows),
  links: Schema.optional(LinksMap),
  lookAlikes: Schema.optional(LookAlikesMap),
});
export type KinEngineTransferApplyInput = typeof KinEngineTransferApplyInput.Type;

export const KinEngineTransferApplied = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  added: NonNegativeInt,
  skipped: NonNegativeInt,
  seq: NonNegativeInt,
  ids: Schema.Array(RecordId),
  repeat: Schema.Boolean,
});
export type KinEngineTransferApplied = typeof KinEngineTransferApplied.Type;

export const KinEngineTransferRun = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  file: Schema.NullOr(Schema.String),
  by: Schema.String,
  byName: Words,
  at: NonNegativeInt,
  added: NonNegativeInt,
  undone: Schema.NullOr(
    Schema.Struct({
      at: NonNegativeInt,
      by: Schema.String,
      byName: Words,
      removed: NonNegativeInt,
      kept: NonNegativeInt,
    }),
  ),
});
export type KinEngineTransferRun = typeof KinEngineTransferRun.Type;

export const KinEngineTransferRunsInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Schema.optional(Name),
});
export type KinEngineTransferRunsInput = typeof KinEngineTransferRunsInput.Type;

export const KinEngineTransferUndoInput = Schema.Struct({
  orgId: KinOrgId,
  batch: BatchId,
  includeChanged: Schema.optional(Schema.Boolean),
});
export type KinEngineTransferUndoInput = typeof KinEngineTransferUndoInput.Type;

export const KinEngineTransferUndone = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  removed: NonNegativeInt,
  kept: Schema.Array(
    Schema.Struct({
      id: RecordId,
      title: Schema.String,
      reason: Words,
    }),
  ),
  alreadyUndone: Schema.Boolean,
});
export type KinEngineTransferUndone = typeof KinEngineTransferUndone.Type;

const ExportListFilter = Schema.Struct({
  name: Name,
  is: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
  from: Schema.optional(Day),
  before: Schema.optional(Day),
});

export const KinEngineTransferExportInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  /** Export one list block as currently filtered and sorted. */
  list: Schema.optional(
    Schema.Struct({
      screen: Name,
      block: BlockId,
      record: Schema.optional(RecordId),
      search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
      filters: Schema.optional(Schema.Array(ExportListFilter).check(Schema.isMaxLength(12))),
      sort: Schema.optional(Schema.Struct({ name: Name, down: Schema.Boolean })),
    }),
  ),
  /** Export every visible record of one kind in this Space. */
  kind: Schema.optional(Name),
});
export type KinEngineTransferExportInput = typeof KinEngineTransferExportInput.Type;

export const KinEngineTransferExportFile = Schema.Struct({
  kind: Name,
  label: Words,
  fileName: Schema.String,
  rows: NonNegativeInt,
  csv: Schema.String,
});
export type KinEngineTransferExportFile = typeof KinEngineTransferExportFile.Type;

export const KinEngineTransferExport = Schema.Struct({
  space: Name,
  spaceName: Words,
  fileName: Schema.String,
  files: Schema.Array(KinEngineTransferExportFile),
  zipBase64: Schema.optional(Schema.String),
});
export type KinEngineTransferExport = typeof KinEngineTransferExport.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineTransferRpcs = [
  Rpc.make("kin.engine.transfer.check", {
    payload: KinEngineTransferCheckInput,
    success: KinEngineTransferCheck,
    error,
  }),
  Rpc.make("kin.engine.transfer.apply", {
    payload: KinEngineTransferApplyInput,
    success: KinEngineTransferApplied,
    error,
  }),
  Rpc.make("kin.engine.transfer.runs", {
    payload: KinEngineTransferRunsInput,
    success: Schema.Struct({ runs: Schema.Array(KinEngineTransferRun) }),
    error,
  }),
  Rpc.make("kin.engine.transfer.undo", {
    payload: KinEngineTransferUndoInput,
    success: KinEngineTransferUndone,
    error,
  }),
  Rpc.make("kin.engine.transfer.export", {
    payload: KinEngineTransferExportInput,
    success: KinEngineTransferExport,
    error,
  }),
] as const;

export const KIN_ENGINE_TRANSFER_RPC_SCOPES = {
  "kin.engine.transfer.check": AuthKinChatScope,
  "kin.engine.transfer.apply": AuthKinChatScope,
  "kin.engine.transfer.runs": AuthKinChatScope,
  "kin.engine.transfer.undo": AuthKinChatScope,
  "kin.engine.transfer.export": AuthKinChatScope,
} as const;
