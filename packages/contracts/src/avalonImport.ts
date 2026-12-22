import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { AvalonDealStage } from "./avalonDeals.ts";
import { AvalonCurrency } from "./avalonMoney.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

/**
 * Bringing clients, contacts and deals in from a spreadsheet saved as CSV: the owner level checks
 * a file with its columns, decides what Avalon can't, imports it, and can take a batch away again.
 * The file travels as base64 in the first check; the host holds it in memory for a while after
 * (`upload`) and keeps nothing of it but what it imports.
 */

export const AVALON_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const AVALON_IMPORT_MAX_ROWS = 50_000;
export const AVALON_IMPORT_MAX_COLUMNS = 200;

/** Where a column of the file goes; `skip` leaves it out. */
const AVALON_IMPORT_TARGETS = [
  "skip",
  "client.name",
  "client.kind",
  "client.address",
  "client.notes",
  "client.source",
  "client.tags",
  "contact.name",
  "contact.role",
  "contact.email",
  "contact.phone",
  "deal.title",
  "deal.stage",
  "deal.value",
  "deal.currency",
  "deal.expected",
  "owner",
] as const;
export const AvalonImportTarget = Schema.Literals(AVALON_IMPORT_TARGETS);
export type AvalonImportTarget = typeof AvalonImportTarget.Type;

/** How the file writes its days: 2026-04-03, 03/04/2026 as day first, or 04/03/2026 month first. */
export const AvalonImportDateFormat = Schema.Literals(["ymd", "dmy", "mdy"]);
export type AvalonImportDateFormat = typeof AvalonImportDateFormat.Type;

const Text = Schema.String.check(Schema.isMaxLength(200));
const ClientReview = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Batch = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,39}$/));
const Source = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/));

/** Echoed with Apply so a replay after a reconnect uses the same targets, not a fresh name match. */
const RowReview = Schema.Struct({
  contacts: Schema.Record(
    Source,
    Schema.Struct({
      id: Text,
      keep: Schema.Array(Schema.Literals(["phones", "emails", "role"])).check(
        Schema.isMaxLength(3),
      ),
    }),
  ).check(Schema.isMaxProperties(AVALON_IMPORT_MAX_ROWS)),
  stages: Schema.Record(Source, Text).check(Schema.isMaxProperties(AVALON_IMPORT_MAX_ROWS)),
  skipped: Schema.Record(Source, Schema.String).check(
    Schema.isMaxProperties(3 * AVALON_IMPORT_MAX_ROWS),
  ),
});

/** A file the host holds for the import under way, from the check that first carried it. */
export const AvalonImportUpload = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/)),
  /** SHA-256 of the file's bytes, in hex: the host refuses an id whose file isn't this one. */
  hash: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type AvalonImportUpload = typeof AvalonImportUpload.Type;

export const AvalonImportFile = Schema.Struct({
  name: Text,
  /** The file's bytes in base64. */
  data: Schema.String.check(
    Schema.isMaxLength(Math.ceil(AVALON_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4),
  ),
});
export type AvalonImportFile = typeof AvalonImportFile.Type;

/** The file the host already holds, in place of its bytes. */
export const AvalonImportFileHeld = Schema.Struct({ name: Text, upload: AvalonImportUpload });
export type AvalonImportFileHeld = typeof AvalonImportFileHeld.Type;

/** What a check or an import names: the file itself, or one the host holds. Older hosts take bytes only. */
export const AvalonImportFileInput = Schema.Union([AvalonImportFile, AvalonImportFileHeld]);
export type AvalonImportFileInput = typeof AvalonImportFileInput.Type;

export const AvalonImportMapping = Schema.Struct({
  /** One per column of the file, in its order. */
  columns: Schema.Array(AvalonImportTarget).check(Schema.isMaxLength(AVALON_IMPORT_MAX_COLUMNS)),
  /** For deal values written without a currency; never assumed. */
  currency: Schema.optional(AvalonCurrency),
  /** Only disambiguates amounts with two valid readings in the chosen currency. */
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(AvalonImportDateFormat),
});
export type AvalonImportMapping = typeof AvalonImportMapping.Type;

/** `same` the client Avalon found, `new` a client of its own, `skip` leave its rows out, or a client's key. */
export const AvalonImportClientDecision = Schema.Union([
  Schema.Literals(["same", "new", "skip"]),
  AvalonRecordKey,
]);
export type AvalonImportClientDecision = typeof AvalonImportClientDecision.Type;

export const AvalonImportDecisions = Schema.Struct({
  /** By the file's client (`source`). */
  clients: Schema.optional(
    Schema.Record(Source, AvalonImportClientDecision).check(Schema.isMaxProperties(5_000)),
  ),
  /** By a stage as the file writes it: one of the company's stage ids, or `skip`. */
  stages: Schema.optional(Schema.Record(Text, Text).check(Schema.isMaxProperties(200))),
});
export type AvalonImportDecisions = typeof AvalonImportDecisions.Type;

export const AvalonImportCheckInput = Schema.Struct({
  orgId: AvalonOrgId,
  file: AvalonImportFileInput,
  /** Absent: Avalon proposes one from the header row and checks nothing yet. */
  mapping: Schema.optional(AvalonImportMapping),
  decisions: Schema.optional(AvalonImportDecisions),
});
export type AvalonImportCheckInput = typeof AvalonImportCheckInput.Type;

export const AvalonImportLeftOut = Schema.Struct({
  /** The file's line, from 1; null for the file as a whole. */
  line: Schema.NullOr(NonNegativeInt),
  reason: Schema.String,
});
export type AvalonImportLeftOut = typeof AvalonImportLeftOut.Type;

export const AvalonImportCounts = Schema.Struct({
  prospects: NonNegativeInt,
  clients: NonNegativeInt,
  contacts: NonNegativeInt,
  deals: NonNegativeInt,
});
export type AvalonImportCounts = typeof AvalonImportCounts.Type;

export const AvalonImportCheck = Schema.Struct({
  /** Named after the file's contents, so the same file imports as the same batch. */
  batch: Batch,
  rows: NonNegativeInt,
  columns: Schema.Array(
    Schema.Struct({
      header: Schema.String,
      sample: Schema.String,
      target: AvalonImportTarget,
      /** Why Avalon leaves it out although it knows the header. */
      note: Schema.optional(Schema.String),
    }),
  ),
  mapping: AvalonImportMapping,
  /** Ask for missing units and ambiguous number or date formats before importing. */
  asks: Schema.Struct({
    currency: Schema.Boolean,
    decimalMark: Schema.optional(Schema.Boolean),
    amountExamples: Schema.optional(
      Schema.Array(
        Schema.Struct({
          line: NonNegativeInt,
          source: Text,
          dot: Text,
          comma: Text,
        }),
      ).check(Schema.isMaxLength(3)),
    ),
    dateFormat: Schema.Boolean,
    dateExamples: Schema.Array(Schema.String),
  }),
  /** False until a mapping is given: the counts and lists below are empty. */
  checked: Schema.Boolean,
  will: AvalonImportCounts,
  matched: NonNegativeInt,
  /** Clients of the file that are ones Avalon has: how it knows, and what it already had. */
  matches: Schema.Array(
    Schema.Struct({
      source: Source,
      name: Schema.String,
      key: AvalonRecordKey,
      existing: Schema.String,
      by: Schema.Literals(["email", "domain", "name"]),
      /** Older hosts silently merge an exact match even when asked to create a new client. */
      canCreate: Schema.optional(Schema.Boolean),
      detail: Schema.String,
      decision: AvalonImportClientDecision,
      /** What Avalon had already, so it keeps its own. */
      kept: Schema.Array(Schema.String),
    }),
  ),
  /** Close to a client Avalon has, never merged by itself. */
  decide: Schema.Array(
    Schema.Struct({
      source: Source,
      name: Schema.String,
      rows: NonNegativeInt,
      candidates: Schema.Array(Schema.Struct({ key: AvalonRecordKey, name: Schema.String })),
      decision: Schema.NullOr(AvalonImportClientDecision),
    }),
  ),
  /** Stages the file names that aren't the company's. */
  stages: Schema.Array(
    Schema.Struct({ value: Schema.String, rows: NonNegativeInt, decision: Schema.NullOr(Text) }),
  ),
  companyStages: Schema.Array(AvalonDealStage),
  /** Offered first when Avalon asks the currency of amounts written without one. */
  homeCurrency: AvalonCurrency,
  /** Rows naming someone who isn't on the team: whoever imports looks after them. */
  ownersUnknown: NonNegativeInt,
  leftOut: Schema.Array(AvalonImportLeftOut),
  more: NonNegativeInt,
  notImported: Schema.Array(Schema.Struct({ header: Schema.String, reason: Schema.String })),
  /** Every decision is made: Import may run. */
  ready: Schema.Boolean,
  /** Fingerprint of the file's mapped client identities and decisions. Absent on older hosts. */
  clientReview: Schema.optional(ClientReview),
  rowReview: Schema.optional(RowReview),
  /** The host holds the file for this import: send this in place of its bytes. Absent from older hosts. */
  upload: Schema.optional(AvalonImportUpload),
});
export type AvalonImportCheck = typeof AvalonImportCheck.Type;

export const AvalonImportApplyInput = Schema.Struct({
  orgId: AvalonOrgId,
  file: AvalonImportFileInput,
  mapping: AvalonImportMapping,
  decisions: Schema.optional(AvalonImportDecisions),
  /** Echo the last check. Optional on the wire so older clients get an actionable refusal. */
  clientReview: Schema.optional(ClientReview),
  rowReview: Schema.optional(RowReview),
  /** The batch the check named: a different file is refused. */
  batch: Batch,
});
export type AvalonImportApplyInput = typeof AvalonImportApplyInput.Type;

export const AvalonImportApplied = Schema.Struct({
  receipt: Schema.optional(Schema.String),
  batch: Batch,
  added: AvalonImportCounts,
  matched: NonNegativeInt,
  /** Fields filled in on clients and contacts Avalon had, which had none. */
  filled: NonNegativeInt,
  leftOut: Schema.Array(AvalonImportLeftOut),
  more: NonNegativeInt,
  noticed: Schema.Struct({ noNextStep: NonNegativeInt, datesPassed: NonNegativeInt }),
});
export type AvalonImportApplied = typeof AvalonImportApplied.Type;

export const AvalonImportUndoInput = Schema.Struct({ orgId: AvalonOrgId, batch: Batch });
export type AvalonImportUndoInput = typeof AvalonImportUndoInput.Type;
export const AvalonImportUndone = Schema.Struct({
  batch: Batch,
  removed: Schema.Struct({
    clients: NonNegativeInt,
    contacts: NonNegativeInt,
    deals: NonNegativeInt,
    other: NonNegativeInt,
  }),
  /** Filled fields emptied again. */
  restored: NonNegativeInt,
  /** What stays, and why: changed since, or in use. */
  kept: Schema.Array(Schema.Struct({ key: Schema.String, reason: Schema.String })),
});
export type AvalonImportUndone = typeof AvalonImportUndone.Type;

export const AvalonImportRunsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonImportRunsInput = typeof AvalonImportRunsInput.Type;
export const AvalonImportRun = Schema.Struct({
  batch: Batch,
  file: Schema.NullOr(Schema.String),
  by: AvalonPersonId,
  at: IsoDateTime,
  added: Schema.Struct({
    clients: NonNegativeInt,
    contacts: NonNegativeInt,
    deals: NonNegativeInt,
    other: NonNegativeInt,
  }),
  undone: Schema.NullOr(Schema.Struct({ at: IsoDateTime, by: AvalonPersonId })),
  /**
   * The import stopped part way, when the host stopped: its first `done` of `of` rows are in, and
   * importing the file again brings the rest. Absent from older hosts.
   */
  stopped: Schema.optional(Schema.Struct({ done: NonNegativeInt, of: NonNegativeInt })),
  /** An undo of it stopped part way, as above: `done` of `of` records taken away. */
  undoStopped: Schema.optional(Schema.Struct({ done: NonNegativeInt, of: NonNegativeInt })),
});
export type AvalonImportRun = typeof AvalonImportRun.Type;
/** A check, import or undo going on now, and how far it is: rows for the first two, records for an undo. */
export const AvalonImportRunning = Schema.Struct({
  action: Schema.Literals(["check", "apply", "undo"]),
  batch: Batch,
  file: Schema.NullOr(Schema.String),
  by: AvalonPersonId,
  at: IsoDateTime,
  done: NonNegativeInt,
  of: NonNegativeInt,
});
export type AvalonImportRunning = typeof AvalonImportRunning.Type;
export const AvalonImportRuns = Schema.Struct({
  runs: Schema.Array(AvalonImportRun),
  /** Absent from older hosts. */
  running: Schema.optional(Schema.Array(AvalonImportRunning)),
});
export type AvalonImportRuns = typeof AvalonImportRuns.Type;

const AVALON_IMPORT_WS_METHODS = {
  check: "avalon.import.check",
  apply: "avalon.import.apply",
  undo: "avalon.import.undo",
  runs: "avalon.import.runs",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonImportRpcs = [
  Rpc.make(AVALON_IMPORT_WS_METHODS.check, {
    payload: AvalonImportCheckInput,
    success: AvalonImportCheck,
    error,
  }),
  Rpc.make(AVALON_IMPORT_WS_METHODS.apply, {
    payload: AvalonImportApplyInput,
    success: AvalonImportApplied,
    error,
  }),
  Rpc.make(AVALON_IMPORT_WS_METHODS.undo, {
    payload: AvalonImportUndoInput,
    success: AvalonImportUndone,
    error,
  }),
  Rpc.make(AVALON_IMPORT_WS_METHODS.runs, {
    payload: AvalonImportRunsInput,
    success: AvalonImportRuns,
    error,
  }),
] as const;

export const AVALON_IMPORT_RPC_SCOPES = {
  // The owner level only; the service decides from the session (`importFile.ts`).
  [AVALON_IMPORT_WS_METHODS.check]: AuthAvalonChatScope,
  [AVALON_IMPORT_WS_METHODS.apply]: AuthAvalonChatScope,
  [AVALON_IMPORT_WS_METHODS.undo]: AuthAvalonChatScope,
  [AVALON_IMPORT_WS_METHODS.runs]: AuthAvalonChatScope,
} as const;
