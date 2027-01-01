import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonEngineBlockId } from "./avalonEngine.ts";
import { AvalonEngineViewFilter, AvalonEngineViewSort } from "./avalonEngineViews.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import {
  AVALON_IMPORT_MAX_COLUMNS,
  AVALON_IMPORT_MAX_FILE_BYTES,
  AvalonImportDateFormat,
  AvalonImportUpload,
} from "./avalonImport.ts";
import { AvalonCurrency } from "./avalonMoney.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

/**
 * Importing CSV or spreadsheet pastes into any Space kind, undoing a batch, and exporting any
 * visible list or whole Space to CSV. Every field, match and rule comes from the Space definition.
 */

/** Every row is tried on every rule at once, holding the company's records meanwhile: ten seconds' worth. */
export const AVALON_ENGINE_TRANSFER_MAX_ROWS = 20_000;

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Words = AvalonTrimmedText;
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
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

/** Zero-based columns containing native or normalized decimals, by CSV record including the header. */
export const AvalonNumberColumns = Schema.Array(
  Schema.Array(NonNegativeInt).check(Schema.isMaxLength(AVALON_IMPORT_MAX_COLUMNS)),
).check(Schema.isMaxLength(AVALON_ENGINE_TRANSFER_MAX_ROWS + 1));
export const AvalonEngineTransferSource = Schema.Union([
  Schema.TaggedStruct("file", {
    name: Text,
    data: Schema.String.check(
      Schema.isMaxLength(Math.ceil(AVALON_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4),
    ),
  }),
  Schema.TaggedStruct("upload", {
    name: Text,
    numberColumns: Schema.optional(AvalonNumberColumns),
    upload: AvalonImportUpload,
  }),
  Schema.TaggedStruct("paste", {
    numberColumns: Schema.optional(AvalonNumberColumns),
    text: Schema.String.check(Schema.isMaxLength(AVALON_IMPORT_MAX_FILE_BYTES)),
    /** The file these rows were read from, when they were not pasted by hand. */
    name: Schema.optional(Text),
  }),
]);
export type AvalonEngineTransferSource = typeof AvalonEngineTransferSource.Type;

export const AvalonEngineTransferMapping = Schema.Struct({
  columns: Schema.Array(TransferTarget).check(Schema.isMaxLength(AVALON_IMPORT_MAX_COLUMNS)),
  currency: Schema.optional(AvalonCurrency),
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(AvalonImportDateFormat),
  /** One answer for every row, for a field no column holds. */
  same: Schema.optional(
    Schema.Record(TransferTarget, CellEdit).check(
      Schema.isMaxProperties(AVALON_IMPORT_MAX_COLUMNS),
    ),
  ),
  /** Links whose names that aren't here are added as new records. */
  adds: Schema.optional(Schema.Array(TransferTarget).check(Schema.isMaxLength(40))),
});
export type AvalonEngineTransferMapping = typeof AvalonEngineTransferMapping.Type;

export const AvalonEngineTransferField = Schema.Struct({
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
export type AvalonEngineTransferField = typeof AvalonEngineTransferField.Type;

export const AvalonEngineTransferColumn = Schema.Struct({
  index: NonNegativeInt,
  header: Schema.String,
  sample: Schema.String,
  target: TransferTarget,
  guessed: Schema.Boolean,
});
export type AvalonEngineTransferColumn = typeof AvalonEngineTransferColumn.Type;

export const AvalonEngineTransferRowProblem = Schema.Struct({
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
export type AvalonEngineTransferRowProblem = typeof AvalonEngineTransferRowProblem.Type;

export const AvalonEngineTransferLinkAsk = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  field: TransferTarget,
  fieldLabel: Words,
  typed: Schema.String,
  candidates: Schema.Array(Schema.Struct({ id: RecordId, title: Schema.String })),
  moreCandidates: NonNegativeInt,
});
export type AvalonEngineTransferLinkAsk = typeof AvalonEngineTransferLinkAsk.Type;

/** Names in a link's column that no record here has, where this person may add such records. */
export const AvalonEngineTransferNewLinks = Schema.Struct({
  field: TransferTarget,
  /** What such records are called. */
  label: Words,
  count: NonNegativeInt,
  /** The first of them. */
  names: Schema.Array(Schema.String),
  /** Whether they are being added, as `mapping.adds` says. */
  adding: Schema.Boolean,
});
export type AvalonEngineTransferNewLinks = typeof AvalonEngineTransferNewLinks.Type;

export const AvalonEngineTransferLookAlike = Schema.Struct({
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
export type AvalonEngineTransferLookAlike = typeof AvalonEngineTransferLookAlike.Type;

export const AvalonEngineTransferPreviewRow = Schema.Struct({
  row: NonNegativeInt,
  line: NonNegativeInt,
  status: Schema.Literals(["ok", "problem", "ask", "skipped"]),
  /** The row whose record this one adds to. */
  joins: Schema.optional(NonNegativeInt),
  values: Schema.Record(Schema.String, Schema.String),
});
export type AvalonEngineTransferPreviewRow = typeof AvalonEngineTransferPreviewRow.Type;

const EditsMap = Schema.Record(
  RowKey,
  Schema.Record(Schema.String, CellEdit).check(Schema.isMaxProperties(AVALON_IMPORT_MAX_COLUMNS)),
).check(Schema.isMaxProperties(AVALON_ENGINE_TRANSFER_MAX_ROWS));
const LinksMap = Schema.Record(
  RowKey,
  Schema.Record(TransferTarget, RecordId).check(Schema.isMaxProperties(40)),
).check(Schema.isMaxProperties(AVALON_ENGINE_TRANSFER_MAX_ROWS));
const Rows = Schema.Array(NonNegativeInt).check(
  Schema.isMaxLength(AVALON_ENGINE_TRANSFER_MAX_ROWS),
);

export const AvalonEngineTransferCheckInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  kind: Name,
  source: AvalonEngineTransferSource,
  mapping: Schema.optional(AvalonEngineTransferMapping),
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(Rows),
  links: Schema.optional(LinksMap),
  /** Rows to add although each looks like a record already here. */
  keepBoth: Schema.optional(Rows),
  /** Rows that are the record of the row above they look like, whatever they say differently. */
  joinRows: Schema.optional(Rows),
});
export type AvalonEngineTransferCheckInput = typeof AvalonEngineTransferCheckInput.Type;

export const AvalonEngineTransferCheck = Schema.Struct({
  space: Name,
  kind: Name,
  kindLabel: Words,
  rows: NonNegativeInt,
  upload: Schema.optional(AvalonImportUpload),
  fields: Schema.Array(AvalonEngineTransferField),
  columns: Schema.Array(AvalonEngineTransferColumn),
  mapping: AvalonEngineTransferMapping,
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
    links: Schema.Array(AvalonEngineTransferLinkAsk),
    moreLinks: NonNegativeInt,
    newLinks: Schema.optional(Schema.Array(AvalonEngineTransferNewLinks)),
    lookAlikes: Schema.Array(AvalonEngineTransferLookAlike),
    /** Every row that looks like a record already here, listed above or not. */
    lookAlikeRows: Schema.Array(NonNegativeInt),
  }),
  problems: Schema.Array(AvalonEngineTransferRowProblem),
  moreProblems: NonNegativeInt,
  /** Every row with a problem, listed above or not. */
  problemRows: Schema.Array(NonNegativeInt),
  /** What else to know before importing: what an undo couldn't take back, what wasn't looked at. */
  notices: Schema.Array(Words),
  /** Days something happened on that haven't come yet, by field: how many rows, and the first of them. */
  ahead: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: Words,
        count: NonNegativeInt,
        /** As the rows are numbered in the check. */
        row: NonNegativeInt,
        day: Schema.String,
        /** As on `AvalonOddDay`. */
        counts: Schema.optional(Schema.Literal(true)),
      }),
    ),
  ),
  preview: Schema.Array(AvalonEngineTransferPreviewRow),
  fingerprint: Schema.String,
});
export type AvalonEngineTransferCheck = typeof AvalonEngineTransferCheck.Type;

export const AvalonEngineTransferApplyInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  kind: Name,
  fingerprint: Schema.String,
  requestId: AvalonRequestId,
  source: AvalonEngineTransferSource,
  mapping: AvalonEngineTransferMapping,
  edits: Schema.optional(EditsMap),
  skipRows: Schema.optional(Rows),
  links: Schema.optional(LinksMap),
  /** Rows to add although each looks like a record already here. */
  keepBoth: Schema.optional(Rows),
  /** Rows that are the record of the row above they look like, whatever they say differently. */
  joinRows: Schema.optional(Rows),
});
export type AvalonEngineTransferApplyInput = typeof AvalonEngineTransferApplyInput.Type;

export const AvalonEngineTransferApplied = Schema.Struct({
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
export type AvalonEngineTransferApplied = typeof AvalonEngineTransferApplied.Type;

/** A file whose rows could go to any kind of any Space. */
export const AvalonEngineTransferFitInput = Schema.Struct({
  orgId: AvalonOrgId,
  name: Text,
  data: Schema.String.check(
    Schema.isMaxLength(Math.ceil(AVALON_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4),
  ),
});
export type AvalonEngineTransferFitInput = typeof AvalonEngineTransferFitInput.Type;

/** The one or two kinds its columns and what is in them suit best; none when nothing stands out. */
export const AvalonEngineTransferFit = Schema.Struct({
  best: Schema.Array(Schema.Struct({ space: Name, kind: Name })),
});
export type AvalonEngineTransferFit = typeof AvalonEngineTransferFit.Type;

export const AvalonEngineTransferRun = Schema.Struct({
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
      /** As the undo itself said it, and `removed` is 0 with it too. */
      stayed: Schema.optional(Words),
    }),
  ),
});
export type AvalonEngineTransferRun = typeof AvalonEngineTransferRun.Type;

export const AvalonEngineTransferRunsInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  kind: Schema.optional(Name),
  /** `next` of the page before. */
  before: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
});
export type AvalonEngineTransferRunsInput = typeof AvalonEngineTransferRunsInput.Type;

export const AvalonEngineTransferRunsPage = Schema.Struct({
  runs: Schema.Array(AvalonEngineTransferRun),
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
        again: Schema.optional(AvalonEngineTransferCheckInput),
      }),
    ),
  ),
});
export type AvalonEngineTransferRunsPage = typeof AvalonEngineTransferRunsPage.Type;

export const AvalonEngineTransferUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  batch: BatchId,
});
export type AvalonEngineTransferUndoInput = typeof AvalonEngineTransferUndoInput.Type;

export const AvalonEngineTransferUndone = Schema.Struct({
  batch: BatchId,
  space: Name,
  kind: Name,
  kindLabel: Words,
  /** How many this undo took back. 0 with `stayed`: a number would tell how many stayed unseen. */
  removed: NonNegativeInt,
  /** How many of the import that this person can open are still there. */
  left: NonNegativeInt,
  /** Said when some stayed on records this person can't open. */
  stayed: Schema.optional(Words),
  kept: Schema.Array(
    Schema.Struct({
      id: RecordId,
      title: Schema.String,
      reason: Words,
    }),
  ),
});
export type AvalonEngineTransferUndone = typeof AvalonEngineTransferUndone.Type;

export const AvalonEngineTransferExportInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  /** Export one list block as currently filtered and sorted. */
  list: Schema.optional(
    Schema.Struct({
      screen: Name,
      block: AvalonEngineBlockId,
      record: Schema.optional(RecordId),
      search: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
      filters: Schema.optional(Schema.Array(AvalonEngineViewFilter).check(Schema.isMaxLength(12))),
      sort: Schema.optional(AvalonEngineViewSort),
    }),
  ),
  /** Export every visible record of one kind in this Space. */
  kind: Schema.optional(Name),
});
export type AvalonEngineTransferExportInput = typeof AvalonEngineTransferExportInput.Type;

export const AvalonEngineTransferExportFile = Schema.Struct({
  kind: Name,
  label: Words,
  fileName: Schema.String,
  rows: NonNegativeInt,
  csv: Schema.String,
});
export type AvalonEngineTransferExportFile = typeof AvalonEngineTransferExportFile.Type;

export const AvalonEngineTransferExport = Schema.Struct({
  space: Name,
  spaceName: Words,
  fileName: Schema.String,
  files: Schema.Array(AvalonEngineTransferExportFile),
  zipBase64: Schema.optional(Schema.String),
});
export type AvalonEngineTransferExport = typeof AvalonEngineTransferExport.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineTransferRpcs = [
  Rpc.make("avalon.engine.transfer.check", {
    payload: AvalonEngineTransferCheckInput,
    success: AvalonEngineTransferCheck,
    error,
  }),
  Rpc.make("avalon.engine.transfer.apply", {
    payload: AvalonEngineTransferApplyInput,
    success: AvalonEngineTransferApplied,
    error,
  }),
  Rpc.make("avalon.engine.transfer.fit", {
    payload: AvalonEngineTransferFitInput,
    success: AvalonEngineTransferFit,
    error,
  }),
  Rpc.make("avalon.engine.transfer.runs", {
    payload: AvalonEngineTransferRunsInput,
    success: AvalonEngineTransferRunsPage,
    error,
  }),
  Rpc.make("avalon.engine.transfer.undo", {
    payload: AvalonEngineTransferUndoInput,
    success: AvalonEngineTransferUndone,
    error,
  }),
  Rpc.make("avalon.engine.transfer.export", {
    payload: AvalonEngineTransferExportInput,
    success: AvalonEngineTransferExport,
    error,
  }),
] as const;

export const AVALON_ENGINE_TRANSFER_RPC_SCOPES = {
  "avalon.engine.transfer.check": AuthAvalonChatScope,
  "avalon.engine.transfer.apply": AuthAvalonChatScope,
  "avalon.engine.transfer.fit": AuthAvalonChatScope,
  "avalon.engine.transfer.runs": AuthAvalonChatScope,
  "avalon.engine.transfer.undo": AuthAvalonChatScope,
  "avalon.engine.transfer.export": AuthAvalonChatScope,
} as const;
