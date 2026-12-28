import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";
import {
  AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "./avalonChat.ts";
import { AVALON_BILL_SENDER_RPC_SCOPES } from "./avalonBillSenders.ts";
import { AvalonCurrency, AvalonDay, AvalonFileRef, AvalonSignedMoney } from "./avalonMoney.ts";
import { AvalonRecordState } from "./avalonWork.ts";

/** Any Space record id (e.g. `expenses:1`) or bill ref returned by bill endpoints. */
export const AvalonBillRecordId = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
export type AvalonBillRecordId = typeof AvalonBillRecordId.Type;

/**
 * Bills in bulk: an owner-level person's bill photos and PDFs, each read once in a quiet turn and
 * made one suggested expense with its file. Nothing counts in Money until kept; keeping, editing
 * and dropping one happen on its record in the Space it is filed in.
 */

export const AVALON_BILL_BATCH_CARD = "bill_batch";
export const AVALON_BILLS_PER_TURN = 12;

/** A rectangle on the upright original photo's 0–1000 grid. */
export const AvalonBillBox = Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int]).check(
  Schema.makeFilter(
    ([x, y, w, h]) => x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1000 && y + h <= 1000,
  ),
);
/** Files one add takes, as one chat message does. */
const AVALON_BILLS_MAX_FILES = 100;

const Text = Schema.String.check(Schema.isMaxLength(300));
const Label = Schema.String.check(Schema.isMaxLength(200));

/** A bill's file, by the sha256 of its bytes as Avalon stored them. */
export const AvalonBillSha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export type AvalonBillSha256 = typeof AvalonBillSha256.Type;
export const AvalonBillBatchId = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
export type AvalonBillBatchId = typeof AvalonBillBatchId.Type;

/**
 * A bill as the owner sees it: still being read, read with its suggested expense waiting, that
 * expense kept or dropped, looking like an expense already recorded, or not read cleanly.
 */
export const AvalonBillState = Schema.Literals([
  "reading",
  "read",
  "kept",
  "dropped",
  "duplicate",
  "unreadable",
]);
export type AvalonBillState = typeof AvalonBillState.Type;

/** What the reading agent read off the bill, with the company's currency if none was printed. */
export const AvalonBillRead = Schema.Struct({
  paymentStatus: Schema.optional(Schema.Literals(["paid", "unpaid", "unknown"])),
  /** Who was paid. */
  vendor: Schema.optional(Label),
  date: Schema.optional(AvalonDay),
  /** The printed figures as plain numbers (`1200.50`), never converted, in `currency`. */
  amount: Schema.optional(Label),
  currency: Schema.optional(AvalonCurrency),
  /** The printed currency symbol or word, when the bill did not print a code. */
  currencyMark: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8))),
  /** Set by Avalon only when the bill did not print its currency. */
  currencyAssumed: Schema.optional(Schema.Literal(true)),
  tax: Schema.optional(Label),
  category: Schema.optional(Label),
  /** The bill's own printed number. */
  number: Schema.optional(Label),
});
export type AvalonBillRead = typeof AvalonBillRead.Type;

/** Tax is part of the signed total, including when a supplier gives money back. */
export const avalonBillTaxFits = (amount: number, tax: number) =>
  amount < 0 ? tax <= 0 && tax >= amount : tax >= 0 && tax <= amount;

export const AvalonBillSaid = Schema.Struct({
  vendor: AvalonBillRead.fields.vendor,
  date: AvalonBillRead.fields.date,
  amount: AvalonBillRead.fields.amount,
  currency: Schema.optional(AvalonCurrency),
  tax: AvalonBillRead.fields.tax,
  category: AvalonBillRead.fields.category,
  number: AvalonBillRead.fields.number,
  paidBy: Schema.optional(AvalonPersonId),
});
export type AvalonBillSaid = typeof AvalonBillSaid.Type;
export const AvalonBillSaidBy = Schema.Struct({
  vendor: Schema.optional(AvalonPersonId),
  date: Schema.optional(AvalonPersonId),
  amount: Schema.optional(AvalonPersonId),
  currency: Schema.optional(AvalonPersonId),
  tax: Schema.optional(AvalonPersonId),
  category: Schema.optional(AvalonPersonId),
  number: Schema.optional(AvalonPersonId),
  paidBy: Schema.optional(AvalonPersonId),
});

const BatchCounts = Schema.Struct({
  read: NonNegativeInt,
  duplicate: NonNegativeInt,
  unreadable: NonNegativeInt,
  /** Of `unreadable`: read cleanly, with an amount or date the owner is to check. */
  check: Schema.optional(NonNegativeInt),
  /** Files whose bytes were already added before, in this company. */
  already: NonNegativeInt,
});

const KeepRevision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{24}$/));
const Keepable = Schema.Struct({
  count: NonNegativeInt,
  revision: KeepRevision,
});

/**
 * The batch's one card, in the adding person's direct chat with the reading agent, updated in
 * place while Avalon reads and once at the end. `text` always says the whole of it in words.
 */
export const AvalonBillBatchCard = Schema.Struct({
  /** The card's fixed words: what older clients show, and all its push carries. */
  text: Text,
  batchId: AvalonBillBatchId,
  from: Schema.optional(Schema.Literal("mail")),
  status: Schema.Literals(["reading", "done"]),
  /** Every image or PDF the add took, the already-added ones included. */
  total: NonNegativeInt,
  /** Of `total`: read, duplicates, unreadable and already added so far. */
  done: NonNegativeInt,
  counts: BatchCounts,
  /** Files refused as neither an image nor a PDF; not in `total`. */
  refused: Schema.optional(NonNegativeInt),
  addedBy: AvalonPersonId,
  /**
   * While reading waits on the reading agent's daily limit: when it resumes. `text` says so too;
   * absent once reading goes on.
   */
  pausedUntil: Schema.optional(IsoDateTime),
  /** Exact unkept amounts, largest category first within each currency. */
  totals: Schema.optional(
    Schema.Array(
      Schema.Struct({
        currency: AvalonCurrency,
        categories: Schema.Array(
          Schema.Struct({
            category: Label,
            amount: Schema.String.check(Schema.isPattern(/^-?\d+(?:\.\d+)?$/)),
          }),
        ),
      }),
    ),
  ),
  needs: Schema.optional(
    Schema.Array(Schema.Struct({ name: Label, reason: Text })).check(Schema.isMaxLength(5)),
  ),
  needsMore: Schema.optional(NonNegativeInt),
  /** Plain notes for mail batches (unconfirmed sender, files not read). */
  notes: Schema.optional(Schema.Array(Text).check(Schema.isMaxLength(10))),
  said: Schema.optional(Schema.Array(Text).check(Schema.isMaxLength(10))),
  saidMore: Schema.optional(Text),
  keepable: Schema.optional(Keepable),
});
export type AvalonBillBatchCard = typeof AvalonBillBatchCard.Type;

export const AvalonBillsAddInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** New uploads made with `attachments.createUploadUrl`, as a chat message's are. */
  attachments: Schema.Array(AvalonAttachment).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AVALON_BILLS_MAX_FILES),
  ),
  clientRequestId: AvalonRequestId,
});
export type AvalonBillsAddInput = typeof AvalonBillsAddInput.Type;

const AddedFile = Schema.Struct({ name: Label, sha256: AvalonBillSha256 });
export const AvalonBillsAddResult = Schema.Struct({
  batchId: AvalonBillBatchId,
  /** Where the batch's card is; absent when nothing new was added, which posts no card. */
  chatId: Schema.optional(AvalonChatId),
  widgetId: Schema.optional(AvalonWidgetId),
  /** The bills this add put in to be read. */
  added: Schema.Array(AddedFile),
  /**
   * Files already added before: nothing new for them, with the expense made for one, if any. A
   * bill dismissed, or whose file a cleared chat took, is added again instead.
   */
  already: Schema.Array(
    Schema.Struct({
      name: Label,
      sha256: AvalonBillSha256,
      expense: Schema.optional(AvalonBillRecordId),
      /** That expense was dropped: restoring it brings it back; this file makes no other. */
      dropped: Schema.optional(Schema.Boolean),
      /** The id this add sent the file under, so a client can tell which chosen file it is. */
      attachmentId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
      /** The batch the earlier bill is in. */
      batchId: Schema.optional(AvalonBillBatchId),
    }),
  ),
  /** Files that are neither an image nor a PDF, each with why. */
  refused: Schema.Array(
    Schema.Struct({
      name: Label,
      reason: Text,
      /** The id this add sent the file under, so a client can tell which chosen file it is. */
      attachmentId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
    }),
  ),
});
export type AvalonBillsAddResult = typeof AvalonBillsAddResult.Type;

export const AvalonBillsListInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** One batch's bills; left out, the batches, newest first. */
  batchId: Schema.optional(AvalonBillBatchId),
  /** The `next` of the page before. */
  cursor: Schema.optional(NonNegativeInt),
  /** The batches with a bill waiting on a person first, then the rest; each part newest first. */
  needsFirst: Schema.optional(Schema.Literal(true)),
});
export type AvalonBillsListInput = typeof AvalonBillsListInput.Type;

export const AvalonBillBatchSummary = Schema.Struct({
  batchId: AvalonBillBatchId,
  addedBy: AvalonPersonId,
  addedAt: IsoDateTime,
  chatId: AvalonChatId,
  widgetId: AvalonWidgetId,
  /** Bills in the batch, dismissed ones left out, by how the owner sees each. */
  bills: NonNegativeInt,
  states: Schema.Struct({
    reading: NonNegativeInt,
    read: NonNegativeInt,
    kept: NonNegativeInt,
    dropped: NonNegativeInt,
    duplicate: NonNegativeInt,
    unreadable: NonNegativeInt,
    /** Of `unreadable`: read cleanly, with an amount or date the owner is to check. */
    check: Schema.optional(NonNegativeInt),
  }),
});
export type AvalonBillBatchSummary = typeof AvalonBillBatchSummary.Type;

export const AvalonBillRow = Schema.Struct({
  sha256: AvalonBillSha256,
  batchId: AvalonBillBatchId,
  /** A batch-local name. The file keeps its own name. */
  name: Schema.optional(Label),
  /** Opened with `assets.createUrl`, as any file on an entry. */
  file: AvalonFileRef,
  mail: Schema.optional(
    Schema.Struct({
      from: TrimmedNonEmptyString.check(Schema.isMaxLength(254)),
      receivedAt: IsoDateTime,
      unconfirmed: Schema.optional(Schema.Literal(true)),
    }),
  ),
  preview: Schema.optional(AvalonFileRef),
  state: AvalonBillState,
  read: AvalonBillRead,
  /** What a person supplied, over the reader's values. */
  said: Schema.optional(AvalonBillSaid),
  saidBy: Schema.optional(AvalonBillSaidBy),
  /** In plain words, what could not be read. */
  problem: Schema.optional(Text),
  /**
   * An unreadable bill read cleanly whose amount or date is the owner's to check: reading it
   * again reads the same.
   */
  readClean: Schema.optional(Schema.Boolean),
  /** An unreadable photo of a kind Avalon can't read: reading it again reads the same. */
  wrongKind: Schema.optional(Schema.Boolean),
  /** With `readClean`: the figure the owner is to check. */
  check: Schema.optional(Schema.Literals(["amount", "date"])),
  /**
   * On a bill one tap may keep: its read and corrections as this row shows them, sent back as
   * `expect`. Absent when a person must look first, and from an older host.
   */
  keepRevision: Schema.optional(KeepRevision),
  /** The suggested expense made for it, as it stands now. */
  expense: Schema.optional(
    Schema.Struct({
      key: AvalonBillRecordId,
      rev: NonNegativeInt,
      title: Schema.String,
      state: Schema.optional(AvalonRecordState),
      /** Its own figures, which a kept or dropped bill shows in place of what was read. */
      vendor: Schema.optional(Label),
      date: Schema.optional(AvalonDay),
      amount: Schema.optional(AvalonSignedMoney),
      tax: Schema.optional(AvalonSignedMoney),
      category: Schema.optional(Label),
    }),
  ),
  /** The expense it looks like, for a duplicate. */
  duplicateOf: Schema.optional(
    Schema.Struct({
      key: AvalonBillRecordId,
      title: Schema.String,
      /** Its own figures, to set beside this bill's; absent from an older host. */
      vendor: Schema.optional(Label),
      date: Schema.optional(AvalonDay),
      amount: Schema.optional(AvalonSignedMoney),
    }),
  ),
  addedAt: IsoDateTime,
});
export type AvalonBillRow = typeof AvalonBillRow.Type;

export const AvalonBillsListResult = Schema.Struct({
  batches: Schema.Array(AvalonBillBatchSummary),
  bills: Schema.Array(AvalonBillRow),
  next: Schema.optional(NonNegativeInt),
});
export type AvalonBillsListResult = typeof AvalonBillsListResult.Type;

export const AvalonBillsKeepReadInput = Schema.Struct({
  orgId: AvalonOrgId,
  batchId: AvalonBillBatchId,
  clientRequestId: AvalonRequestId,
  /** If present, only the set drawn with this count and revision may be kept. */
  expect: Schema.optional(Keepable),
});
export type AvalonBillsKeepReadInput = typeof AvalonBillsKeepReadInput.Type;
export const AvalonBillsKeepReadResult = Schema.Struct({
  kept: Schema.Array(AvalonBillRecordId),
  skipped: Schema.Array(
    Schema.Struct({
      sha256: AvalonBillSha256,
      key: Schema.optional(AvalonBillRecordId),
      why: Text,
      /** Read cleanly, left for the owner to check its amount or date. */
      check: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type AvalonBillsKeepReadResult = typeof AvalonBillsKeepReadResult.Type;
export class AvalonBillsKeepReadChanged extends Schema.TaggedError<AvalonBillsKeepReadChanged>()(
  "AvalonBillsKeepReadChanged",
  { message: Schema.String },
) {}

export const AvalonBillsAddAnywayInput = Schema.Struct({
  orgId: AvalonOrgId,
  sha256: AvalonBillSha256,
  clientRequestId: AvalonRequestId,
});
export type AvalonBillsAddAnywayInput = typeof AvalonBillsAddAnywayInput.Type;
export const AvalonBillsAddAnywayResult = Schema.Struct({ expense: AvalonBillRecordId });
export type AvalonBillsAddAnywayResult = typeof AvalonBillsAddAnywayResult.Type;

export const AvalonBillsKeepEnteredInput = Schema.Struct({
  ...AvalonBillsAddAnywayInput.fields,
  entered: AvalonBillRead,
  /**
   * One tap on the figures a row showed, not figures a person typed: kept only while the bill
   * still has this `keepRevision`, never over a newer correction.
   */
  expect: Schema.optional(KeepRevision),
});
export type AvalonBillsKeepEnteredInput = typeof AvalonBillsKeepEnteredInput.Type;
export const AvalonBillsKeepEnteredResult = Schema.Union([
  AvalonBillsAddAnywayResult,
  Schema.Struct({ duplicateOf: AvalonBillRecordId }),
]);
export type AvalonBillsKeepEnteredResult = typeof AvalonBillsKeepEnteredResult.Type;

export const AvalonBillsDismissInput = Schema.Struct({
  orgId: AvalonOrgId,
  sha256: AvalonBillSha256,
});
export type AvalonBillsDismissInput = typeof AvalonBillsDismissInput.Type;
export const AvalonBillsDismissResult = Schema.Struct({ dismissed: Schema.Boolean });
export type AvalonBillsDismissResult = typeof AvalonBillsDismissResult.Type;

/** One bill, or every unreadable one of a batch. */
export const AvalonBillsReadAgainInput = Schema.Struct({
  orgId: AvalonOrgId,
  sha256: Schema.optional(AvalonBillSha256),
  batchId: Schema.optional(AvalonBillBatchId),
});
export type AvalonBillsReadAgainInput = typeof AvalonBillsReadAgainInput.Type;
export const AvalonBillsReadAgainResult = Schema.Struct({ queued: NonNegativeInt });
export type AvalonBillsReadAgainResult = typeof AvalonBillsReadAgainResult.Type;

const AVALON_BILL_WS_METHODS = {
  add: "avalon.bills.add",
  list: "avalon.bills.list",
  keepRead: "avalon.bills.keepRead",
  addAnyway: "avalon.bills.addAnyway",
  keepEntered: "avalon.bills.keepEntered",
  dismiss: "avalon.bills.dismiss",
  readAgain: "avalon.bills.readAgain",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// Owner and co-owner only, on the server, as expenses typed by hand are.
export const AvalonBillRpcs = [
  Rpc.make(AVALON_BILL_WS_METHODS.add, {
    payload: AvalonBillsAddInput,
    success: AvalonBillsAddResult,
    error,
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.list, {
    payload: AvalonBillsListInput,
    success: AvalonBillsListResult,
    error,
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.keepRead, {
    payload: AvalonBillsKeepReadInput,
    success: AvalonBillsKeepReadResult,
    error: Schema.Union([
      AvalonChatError,
      EnvironmentAuthorizationError,
      AvalonBillsKeepReadChanged,
    ]),
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.addAnyway, {
    payload: AvalonBillsAddAnywayInput,
    success: AvalonBillsAddAnywayResult,
    error,
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.keepEntered, {
    payload: AvalonBillsKeepEnteredInput,
    success: AvalonBillsKeepEnteredResult,
    error,
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.dismiss, {
    payload: AvalonBillsDismissInput,
    success: AvalonBillsDismissResult,
    error,
  }),
  Rpc.make(AVALON_BILL_WS_METHODS.readAgain, {
    payload: AvalonBillsReadAgainInput,
    success: AvalonBillsReadAgainResult,
    error,
  }),
] as const;

export const AVALON_BILL_RPC_SCOPES = {
  ...AVALON_BILL_SENDER_RPC_SCOPES,
  [AVALON_BILL_WS_METHODS.add]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.list]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.keepRead]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.addAnyway]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.keepEntered]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.dismiss]: AuthAvalonChatScope,
  [AVALON_BILL_WS_METHODS.readAgain]: AuthAvalonChatScope,
} as const;
