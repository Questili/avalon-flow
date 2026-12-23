import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinEngineViewFilter, KinEngineViewSort } from "./kinEngineViews.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import {
  KIN_IMPORT_MAX_COLUMNS,
  KIN_IMPORT_MAX_FILE_BYTES,
  KinImportDateFormat,
  KinImportUpload,
} from "./kinImport.ts";
import { KinCurrency } from "./kinMoney.ts";
import { KinRequestId } from "./kinSchemas.ts";

/**
 * Importing CSV or spreadsheet pastes into any Space kind, undoing a batch, and exporting any
 * visible list or whole Space to CSV. Every field, match and rule comes from the Space definition.
 */

/** Every row is tried on every rule at once, holding the company's records meanwhile: ten seconds' worth. */
export const KIN_ENGINE_TRANSFER_MAX_ROWS = 20_000;

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = KinTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const BlockId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Text = Schema.String.check(Schema.isMaxLength(200));
const CellEdit = Schema.String.check(Schema.isMaxLength(4_000));
const BatchId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/));
const RowKey = Schema.String.check(Schema.isPattern(/^[1-9]\d{0,5}$/));

/**
 * Where a column goes: "skip", "currency", "stage", a field of the kind, or a field of the one record
 * of another kind a row holds beside it, as "kind.field". A field of what a link adds is "link.field".
 */
const TransferTarget = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_]{0,59}(?:\.[a-z][a-z0-9_]{0,59})?$/),
);
/** Records of another kind that come in beside these: how many, and what they are called. */
const Beside = Schema.optional(
  Schema.Array(Schema.Struct({ kind: Name, label: Words, count: NonNegativeInt })),
);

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
    /** The file these rows were read from, when they were not pasted by hand. */
    name: Schema.optional(Text),
  }),
]);
export type KinEngineTransferSource = typeof KinEngineTransferSource.Type;

export const KinEngineTransferMapping = Schema.Struct({
  columns: Schema.Array(TransferTarget).check(Schema.isMaxLength(KIN_IMPORT_MAX_COLUMNS)),
  currency: Schema.optional(KinCurrency),
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(KinImportDateFormat),
  /** One answer for every row, for a field no column holds. */
  same: Schema.optional(
    Schema.Record(TransferTarget, CellEdit).check(Schema.isMaxProperties(KIN_IMPORT_MAX_COLUMNS)),
  ),
  /** Links whose names that aren't here are added as new records. */
  adds: Schema.optional(Schema.Array(TransferTarget).check(Schema.isMaxLength(40))),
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
  /** Every row with this same cell and this same problem, so one answer settles them all. */
  rows: Schema.Array(NonNegativeInt),
  /** 1-based line number in the CSV or paste. */
  line: NonNegativeInt,
  field: Schema.optional(TransferTarget),
  fieldLabel: Schema.optional(Words),
  /** The whole cell as it stands. */
  value: Schema.String,
  say: Words,
  /** Whole cells that would fit: valid choices or nearest names when helpful. */
  fits: Schema.optional(Schema.Array(Schema.String)),
});
export type KinEngineTransferRowProblem = typeof KinEngineTransferRowProblem.Type;

export const KinEngineTransferLinkAsk = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  field: TransferTarget,
  fieldLabel: Words,
  typed: Schema.String,
  candidates: Schema.Array(Schema.Struct({ id: RecordId, title: Schema.String })),
  moreCandidates: NonNegativeInt,
});
export type KinEngineTransferLinkAsk = typeof KinEngineTransferLinkAsk.Type;

/** Names in a link's column that no record here has, where this person may add such records. */
export const KinEngineTransferNewLinks = Schema.Struct({
  field: TransferTarget,
  /** What such records are called. */
  label: Words,
  count: NonNegativeInt,
  /** The first of them. */
  names: Schema.Array(Schema.String),
  /** Whether they are being added, as `mapping.adds` says. */
  adding: Schema.Boolean,
});
export type KinEngineTransferNewLinks = typeof KinEngineTransferNewLinks.Type;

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
  /** The row above that may be the same record; `joinRows` says it is, by what that row says. */
  joins: Schema.optional(NonNegativeInt),
});
export type KinEngineTransferLookAlike = typeof KinEngineTransferLookAlike.Type;

export const KinEngineTransferPreviewRow = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  status: Schema.Literals(["ok", "problem", "ask", "skipped"]),
  /** The row whose record this one adds to. */
  joins: Schema.optional(NonNegativeInt),
  values: Schema.Record(Schema.String, Schema.String),
});
export type KinEngineTransferPreviewRow = typeof KinEngineTransferPreviewRow.Type;

const EditsMap = Schema.Record(
  RowKey,
  Schema.Record(Schema.String, CellEdit).check(Schema.isMaxProperties(KIN_IMPORT_MAX_COLUMNS)),
).check(Schema.isMaxProperties(KIN_ENGINE_TRANSFER_MAX_ROWS));
const LinksMap = Schema.Record(
  RowKey,
  Schema.Record(TransferTarget, RecordId).check(Schema.isMaxProperties(40)),
).check(Schema.isMaxProperties(KIN_ENGINE_TRANSFER_MAX_ROWS));
const Rows = Schema.Array(NonNegativeInt).check(Schema.isMaxLength(KIN_ENGINE_TRANSFER_MAX_ROWS));

export const KinEngineTransferCheckInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Name,
  source: KinEngineTransferSource,
  mapping: Schema.optional(KinEngineTransferMapping),
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(Rows),
  links: Schema.optional(LinksMap),
  /** Rows to add although each looks like a record already here. */
  keepBoth: Schema.optional(Rows),
  /** Rows that are the record of the row above they look like, whatever they say differently. */
  joinRows: Schema.optional(Rows),
});
export type KinEngineTransferCheckInput = typeof KinEngineTransferCheckInput.Type;

export const KinEngineTransferCheck = Schema.Struct({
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
  beside: Beside,
  skippedCount: NonNegativeInt,
  asks: Schema.Struct({
    /** Needed fields that no column holds, each with nothing said for every row. */
    fields: Schema.optional(Schema.Array(TransferTarget)),
    dateFormat: Schema.optional(Schema.Boolean),
    dateExamples: Schema.optional(Schema.Array(Schema.String)),
    currency: Schema.optional(Schema.Boolean),
    decimalMark: Schema.optional(Schema.Boolean),
    links: Schema.Array(KinEngineTransferLinkAsk),
    moreLinks: NonNegativeInt,
    newLinks: Schema.optional(Schema.Array(KinEngineTransferNewLinks)),
    lookAlikes: Schema.Array(KinEngineTransferLookAlike),
    /** Every row that looks like a record already here, listed above or not. */
    lookAlikeRows: Schema.Array(NonNegativeInt),
  }),
  problems: Schema.Array(KinEngineTransferRowProblem),
  moreProblems: NonNegativeInt,
  /** Every row with a problem, listed above or not. */
  problemRows: Schema.Array(NonNegativeInt),
  /** What else to know before importing: what an undo couldn't take back, what wasn't looked at. */
  notices: Schema.Array(Words),
  preview: Schema.Array(KinEngineTransferPreviewRow),
  fingerprint: Schema.String,
});
export type KinEngineTransferCheck = typeof KinEngineTransferCheck.Type;

export const KinEngineTransferApplyInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Name,
  fingerprint: Schema.String,
  requestId: KinRequestId,
  source: KinEngineTransferSource,
  mapping: KinEngineTransferMapping,
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(Rows),
  links: Schema.optional(LinksMap),
  /** Rows to add although each looks like a record already here. */
  keepBoth: Schema.optional(Rows),
  /** Rows that are the record of the row above they look like, whatever they say differently. */
  joinRows: Schema.optional(Rows),
});
export type KinEngineTransferApplyInput = typeof KinEngineTransferApplyInput.Type;

export const KinEngineTransferApplied = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  added: NonNegativeInt,
  beside: Beside,
  skipped: NonNegativeInt,
  seq: NonNegativeInt,
  ids: Schema.Array(RecordId),
  repeat: Schema.Boolean,
});
export type KinEngineTransferApplied = typeof KinEngineTransferApplied.Type;

/** A file whose rows could go to any kind of any Space. */
export const KinEngineTransferFitInput = Schema.Struct({
  orgId: KinOrgId,
  name: Text,
  data: Schema.String.check(Schema.isMaxLength(Math.ceil(KIN_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4)),
});
export type KinEngineTransferFitInput = typeof KinEngineTransferFitInput.Type;

/** The one or two kinds its columns and what is in them suit best; none when nothing stands out. */
export const KinEngineTransferFit = Schema.Struct({
  best: Schema.Array(Schema.Struct({ space: Name, kind: Name })),
});
export type KinEngineTransferFit = typeof KinEngineTransferFit.Type;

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
  beside: Beside,
  undone: Schema.NullOr(
    Schema.Struct({
      at: NonNegativeInt,
      by: Schema.String,
      byName: Words,
      removed: NonNegativeInt,
      /** How many it left in place. Undoing again takes those that can go by then. */
      left: NonNegativeInt,
    }),
  ),
});
export type KinEngineTransferRun = typeof KinEngineTransferRun.Type;

export const KinEngineTransferRunsInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  kind: Schema.optional(Name),
  /** `next` of the page before. */
  before: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
});
export type KinEngineTransferRunsInput = typeof KinEngineTransferRunsInput.Type;

export const KinEngineTransferRunsPage = Schema.Struct({
  runs: Schema.Array(KinEngineTransferRun),
  next: Schema.optional(Schema.String),
  /** This person's own imports into it still being added: each file's name, null for pasted rows. */
  running: Schema.optional(Schema.Array(Schema.NullOr(Words))),
  /** This person's own imports into it that never finished: nothing of them was added. */
  lost: Schema.optional(
    Schema.Array(
      Schema.Struct({
        batch: BatchId,
        file: Schema.String,
        /** What to check again, while the host still holds the file. */
        again: Schema.optional(KinEngineTransferCheckInput),
      }),
    ),
  ),
});
export type KinEngineTransferRunsPage = typeof KinEngineTransferRunsPage.Type;

export const KinEngineTransferUndoInput = Schema.Struct({
  orgId: KinOrgId,
  batch: BatchId,
});
export type KinEngineTransferUndoInput = typeof KinEngineTransferUndoInput.Type;

export const KinEngineTransferUndone = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  /** How many this undo took back. */
  removed: NonNegativeInt,
  /** How many of the import are still there, with those this person can't open. */
  left: NonNegativeInt,
  kept: Schema.Array(
    Schema.Struct({
      id: RecordId,
      title: Schema.String,
      reason: Words,
    }),
  ),
});
export type KinEngineTransferUndone = typeof KinEngineTransferUndone.Type;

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
      filters: Schema.optional(Schema.Array(KinEngineViewFilter).check(Schema.isMaxLength(12))),
      sort: Schema.optional(KinEngineViewSort),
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
  Rpc.make("kin.engine.transfer.fit", {
    payload: KinEngineTransferFitInput,
    success: KinEngineTransferFit,
    error,
  }),
  Rpc.make("kin.engine.transfer.runs", {
    payload: KinEngineTransferRunsInput,
    success: KinEngineTransferRunsPage,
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
  "kin.engine.transfer.fit": AuthKinChatScope,
  "kin.engine.transfer.runs": AuthKinChatScope,
  "kin.engine.transfer.undo": AuthKinChatScope,
  "kin.engine.transfer.export": AuthKinChatScope,
} as const;
