// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  AVALON_BILL_BATCH_CARD,
  AvalonBillBatchCard,
  avalonBillTaxFits,
  type AvalonBillBatchSummary,
  type AvalonBillRead,
  type AvalonBillRow,
  type AvalonBillState,
  type AvalonBillsKeepReadResult,
  type AvalonBillsListResult,
} from "@t3tools/contracts/avalonBills";
import type { AvalonOrgId, AvalonWidget } from "@t3tools/contracts/avalonChat";
import {
  formatAvalonMoney,
  avalonCurrency,
  parseAvalonMoney,
  avalonLocalFigure,
} from "@t3tools/contracts/avalonCurrency";
import type { AvalonFileRef, AvalonSignedMoney } from "@t3tools/contracts/avalonMoney";
import { formatAvalonWhen, avalonWhenFormat } from "@t3tools/contracts/avalonWhen";
import type { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { msg } from "gt-i18n";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { avalonCategoryLabel, avalonListSend, avalonMoneyText } from "./avalonLists.ts";
import { createAvalonPagedList, mapPage, type AvalonPagedListState } from "./avalonWorkList.ts";

/**
 * Bills added in bulk, as both apps show them: the words, what each bill offers by its state, the
 * files an add takes, and the upload-then-add steps. The host reads, records and decides; this
 * only says it.
 */

export const AVALON_BILLS = {
  add: "Scan bills",
  title: "Scan bills",
  offline: msg("You're not connected to Avalon Flow. Bills can be scanned once you are."),
  notABill: "Only photos and PDFs are read as bills.",
  uploadFailed: "Couldn't upload this one.",
  review: "Review",
  /** On Expenses: where bills added in bulk are, once there are any. */
  added: "Bills added",
  /** Money's own page of every scan: photos Avalon reads, never money owed. */
  scanned: "Scanned bills",
  /** Below the batches when older ones are still on the host (web). */
  earlier: "Earlier bills",
  needsYou: "Needs you",
  theRest: "Kept, dropped or still reading",
  batchTitle: (addedAt: string, now: Date) =>
    `Bills added on ${avalonBillDay(addedAt, now)}, ${timeOfDay.format(new Date(addedAt))}`,
  toLookAt: (bills: number) => (bills === 1 ? "1 bill to look at" : `${bills} bills to look at`),
  newest: (addedAt: string, now: Date) => `Newest on ${avalonBillDay(addedAt, now)}`,
  state: {
    reading: "Reading…",
    read: "Read",
    kept: "Kept",
    keptToPay: "Kept · to pay",
    dropped: "Dropped",
    unreadable: "Couldn't read this one",
    /** Read cleanly, but its amount or date is the owner's to check. */
    check: "Check this one",
    checkAmount: "Check the amount",
    checkDate: "Check the date",
    /** Every other figure was read; the date was left blank. */
    needsDate: "Needs its date",
    duplicate: (key: string, title: string) =>
      `Looks like ${isUnkeptBill(key) ? "" : `${key} `}${title}`.trim(),
  } as const,
  field: {
    vendor: "Who was paid",
    date: "Date",
    amount: "Amount",
    tax: "Tax",
    category: "Category",
    number: "Bill number",
    paymentStatus: "Payment status",
  },
  action: {
    keep: msg({ context: "verb, records this scanned bill as an expense" })`Keep`,
    addAnyway: "Add anyway",
    dismiss: "Dismiss",
    readAgain: "Read again",
    fix: "Fix and keep",
  },
  /** A bill not read cleanly, its read filled in for the person to finish and keep. */
  fix: {
    title: "Fix and keep",
    hint: "What Avalon Flow read is filled in. Fill in what's missing, and it's kept.",
    currency: "Currency",
    needed: "Needed",
    statuses: { paid: "Paid", unpaid: "Unpaid", unknown: "Choose payment status" },
    /** Each needed figure as the "Still needed" line names it. */
    need: { vendor: "who was paid", date: "date", amount: "amount" },
    keep: "Keep",
    problem: {
      vendor: "Enter who was paid.",
      date: "Enter the date.",
      amount: "Enter the amount.",
      paymentStatus: "Choose paid or unpaid.",
      tax: "The tax isn't a valid amount.",
    },
  },
  readUnreadAgain: (count: number) =>
    count === 1 ? "Read the unread one again" : `Read the ${count} unread again`,
  needsDate: "Every other figure was read: fix the date and keep it, or read it again.",
  open: (key: string) => `Open ${key}`,
  keepAll: "Keep all that read cleanly",
  loadFailed: "Couldn't load these bills",
  none: {
    title: "No bills scanned yet",
    detail: "Add photos or PDFs of bills. Avalon Flow reads each one and suggests an expense.",
  },
  allDismissed: {
    title: "Nothing left here",
    detail: "Every bill added that day was dismissed.",
  },
  /** Above the batches when a link names one that isn't there. */
  noBatch: "That batch isn't here.",
  gone: {
    title: "These bills aren't here any more",
    detail: "A bill that was kept is in its Space.",
  },
  onlyOwner: {
    title: "Bills are for the owners",
    detail: "Only an owner adds and keeps bills.",
  },
  /** The card in Finance's chat; its sentence, totals and needs are the host's own. */
  card: {
    keep: (count: number) =>
      count === 1 ? "Keep 1 that read cleanly" : `Keep all ${count} that read cleanly`,
    more: (count: number) =>
      count === 1 ? "And 1 more in Review." : `And ${count} more in Review.`,
    stale: "These bills changed since this card was drawn: look again.",
  },
  /** What Money's Add › Bills readies in the chat with the agent that reads bills. */
  composer: "Bills to add",
  /** Under that chat's composer: a browser opens no file picker after the chat loads. */
  attachLine: "Attach the bills with the paperclip, then send.",
  /** Beside a bill's figures when its currency was not printed and Avalon took the company's. */
  currencyAssumed: (currency: string) => `No currency printed: read as ${currency}`,
  /** The host's own words on the expense a mailed bill becomes. */
  fromMail: (address: string, date: string) =>
    `Read by Avalon Flow from a mail from ${address}, received ${date}.`,
  senderUnconfirmed: "Sender not confirmed by the mail server.",
} as const;

/** A possible duplicate's pill, and the heads of the two bills set side by side. */
export const AVALON_BILL_COMPARE = {
  possible: msg("Possible duplicate"),
  thisBill: msg("This bill"),
  anotherBill: msg("Another bill"),
  same: msg("Same"),
  different: msg("Different"),
} as const;

const dayOfYear = avalonWhenFormat("dateYear", { zone: "UTC" });
const dayInYear = avalonWhenFormat("date");
const dayWithYear = avalonWhenFormat("dateYear");
const timeOfDay = avalonWhenFormat("time");

/** "24 Nov" this year, "24 Nov 2025" before it, in the reader's own zone. */
function avalonBillDay(iso: string, now: Date) {
  const when = new Date(iso);
  return when.getFullYear() === now.getFullYear()
    ? dayInYear.format(when)
    : dayWithYear.format(when);
}

// What an add takes

const extensionOf = (name: string) => name.split(".").at(-1)?.toLowerCase() ?? "";

/** Null for a photo or a PDF, which Avalon reads as bills; else why not, before anything uploads. */
export function avalonBillFileRefusal(file: {
  readonly name: string;
  readonly mimeType: string;
}): string | null {
  const mime = file.mimeType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (mime.startsWith("image/") || mime === "application/pdf") return null;
  // A picker can leave the type blank; the name still says what the file is.
  if (mime === "" || mime === "application/octet-stream")
    return ["pdf", "jpg", "jpeg", "png", "gif", "webp", "heic", "heif"].includes(
      extensionOf(file.name),
    )
      ? null
      : AVALON_BILLS.notABill;
  return AVALON_BILLS.notABill;
}

export const avalonBillIsPdf = (file: { readonly name: string; readonly mimeType: string }) =>
  file.mimeType.toLowerCase().startsWith("application/pdf") || extensionOf(file.name) === "pdf";

/** Any file that is not a picture (a PDF, a mailed bill's text) shows as a file, never drawn. */
export const avalonBillAsFile = (file: { readonly name: string; readonly mimeType: string }) =>
  avalonBillIsPdf(file) || !file.mimeType.toLowerCase().startsWith("image/");

// One bill on the review list

export type AvalonBillAction =
  | "keep"
  | "addAnyway"
  | "dismiss"
  | "openDuplicate"
  | "readAgain"
  | "fix"
  | "openExpense";

export type AvalonBillTone = "muted" | "active" | "attention" | "done";

export interface AvalonBillField {
  readonly key: keyof typeof AVALON_BILLS.field;
  readonly label: string;
  /** Null for a blank the reader left: shown empty, never filled in. */
  readonly value: string | null;
}

/** A duplicate beside the expense it looks like, one figure a line. */
export interface AvalonBillCompare {
  /** The recorded expense's key; null for another bill not kept yet, which has none to show. */
  readonly key: string | null;
  readonly rows: ReadonlyArray<{
    readonly key: "vendor" | "amount" | "date";
    readonly label: string;
    readonly mine: string | null;
    readonly other: string | null;
    readonly same: boolean;
  }>;
}

/** What one tap sends: the figures its row shows, and the host's mark of the read they came from. */
export interface AvalonBillKeepNow {
  readonly entered: AvalonBillRead;
  readonly expect: string;
}

export interface AvalonBillRowView {
  readonly key: string;
  readonly row: AvalonBillRow;
  /** The original, which a tap opens. */
  readonly file: AvalonFileRef;
  /** What the list draws: the host's smaller copy when it has one. */
  readonly picture: AvalonFileRef;
  readonly pdf: boolean;
  /** Any file that is not a picture (a PDF, a mailed bill's text) shows as a file, never drawn. */
  readonly asFile: boolean;
  /** What its taps call it: vendor and amount once read, else its number in the batch. */
  readonly name: string;
  readonly label: string;
  readonly tone: AvalonBillTone;
  readonly fields: ReadonlyArray<AvalonBillField>;
  readonly vendor: string | null;
  readonly amount: string | null;
  /** Every other figure read, on one line under who was paid. */
  readonly details: string;
  /** Null when a person must look at the figures first. */
  readonly keep: AvalonBillKeepNow | null;
  /** Null when it is no duplicate, or an older host sent none of the other's figures. */
  readonly compare: AvalonBillCompare | null;
  /** "No currency printed: read as INR" beside figures read in a currency Avalon assumed. */
  readonly currencyNote: string | null;
  readonly problem: string | null;
  readonly actions: ReadonlyArray<AvalonBillAction>;
  /** The record made for it, which its link opens. */
  readonly expense: { readonly key: AvalonRecordKey; readonly rev: number } | null;
  readonly duplicateOf: AvalonRecordKey | null;
  /** Why "Keep all" left it, in the host's words, until the list reads again. */
  readonly skipped: string | null;
  /** Who mailed it and when, for a bill that came by mail; never its subject or body. */
  readonly mailLine: string | null;
  readonly accessibilityLabel: string;
}

const TONE: Record<AvalonBillState, AvalonBillTone> = {
  reading: "muted",
  read: "active",
  kept: "done",
  dropped: "muted",
  duplicate: "attention",
  unreadable: "attention",
};

/** A printed amount in its own currency, never converted; as printed when it won't read as one. */
function avalonBillAmountText(amount: string | undefined, currency: string | undefined) {
  if (amount === undefined || amount.trim() === "") return null;
  if (currency === undefined) return amount.trim();
  const read = parseAvalonMoney(amount, currency, { decimalMark: "." });
  return "money" in read && read.money.currency === currency
    ? avalonMoneyText(read.money, true)
    : `${amount.trim()} ${currency}`;
}

// The host's own problem when it has no more to say: the label already says it.
const COULD_NOT_READ = "Avalon Flow could not read this one";
const LEGACY_COULD_NOT_READ = "Avalon could not read this one";

const blank = (value: string | undefined) =>
  value === undefined || value.trim() === "" ? null : value.trim();

/** What the reader read off the bill, every field in its place, a blank left empty. */
function avalonBillFields(
  read: AvalonBillRead,
  categoryLabel: (category: string) => string = (category) => avalonCategoryLabel(category),
): ReadonlyArray<AvalonBillField> {
  const category = blank(read.category);
  const day = blank(read.date);
  return [
    { key: "vendor", label: AVALON_BILLS.field.vendor, value: blank(read.vendor) },
    {
      key: "date",
      label: AVALON_BILLS.field.date,
      value: day === null ? null : dayOfYear.format(new Date(`${day}T00:00:00Z`)),
    },
    {
      key: "amount",
      label: AVALON_BILLS.field.amount,
      value: avalonBillAmountText(read.amount, read.currency),
    },
    {
      key: "tax",
      label: AVALON_BILLS.field.tax,
      value: avalonBillAmountText(read.tax, read.currency),
    },
    {
      key: "category",
      label: AVALON_BILLS.field.category,
      value: category === null ? null : categoryLabel(category),
    },
    { key: "number", label: AVALON_BILLS.field.number, value: blank(read.number) },
    ...(read.paymentStatus && read.paymentStatus !== "unknown"
      ? [
          {
            key: "paymentStatus" as const,
            label: AVALON_BILLS.field.paymentStatus,
            value: AVALON_BILLS.fix.statuses[read.paymentStatus],
          },
        ]
      : []),
  ];
}

function actionsOf(
  row: AvalonBillRow,
  keep: AvalonBillKeepNow | null,
): ReadonlyArray<AvalonBillAction> {
  switch (row.state) {
    case "read":
      return keep === null ? ["fix", "dismiss"] : ["keep", "fix", "dismiss"];
    case "duplicate":
      return row.duplicateOf === undefined || isUnkeptBill(row.duplicateOf.key)
        ? ["addAnyway", "dismiss"]
        : ["addAnyway", "dismiss", "openDuplicate"];
    case "unreadable":
      // A clean read in question, or a photo Avalon can't read, reads the same again.
      return row.readClean === true || row.wrongKind === true
        ? ["fix", "dismiss"]
        : ["fix", "readAgain", "dismiss"];
    case "kept":
    case "dropped":
      return row.expense === undefined ? [] : ["openExpense"];
    case "reading":
      return [];
  }
}

/** The host names a bill nobody kept yet by its file, not by a record there is to open. */
const isUnkeptBill = (key: string) => key.startsWith("bill:");

/**
 * What one tap keeps: a clean read the host says one tap may keep, with every figure the form asks
 * for. An older host can't tell a tap from figures typed in, so there it goes through the form.
 */
function avalonBillKeepNow(row: AvalonBillRow): AvalonBillKeepNow | null {
  const expect = row.keepRevision;
  if (row.state !== "read" || expect === undefined || row.mail?.unconfirmed === true) return null;
  const read = effectiveBill(row);
  if (blank(read.currency) === null) return null;
  const category = blank(read.category);
  // The host writes figures with a point, whatever the reader's own locale.
  const checked = avalonBillFixInput(
    avalonBillFixStart(row, "", category === null ? [] : [category]),
    "en",
  );
  return checked.ok ? { entered: checked.entered, expect } : null;
}

const dayText = (day: string | null | undefined) =>
  day === null || day === undefined ? null : dayOfYear.format(new Date(`${day}T00:00:00Z`));

function avalonBillCompare(row: AvalonBillRow): AvalonBillCompare | null {
  const other = row.duplicateOf;
  if (row.state !== "duplicate" || other === undefined) return null;
  if (other.vendor === undefined && other.date === undefined && other.amount === undefined)
    return null;
  const read = effectiveBill(row);
  const line = (key: "vendor" | "amount" | "date", mine: string | null, theirs: string | null) => ({
    key,
    label: AVALON_BILLS.field[key],
    mine,
    other: theirs,
    same: mine !== null && mine.toLowerCase() === theirs?.toLowerCase(),
  });
  return {
    key: isUnkeptBill(other.key) ? null : other.key,
    rows: [
      line("vendor", blank(read.vendor), blank(other.vendor)),
      line(
        "amount",
        avalonBillAmountText(read.amount, read.currency),
        other.amount === undefined ? null : avalonMoneyText(other.amount, true),
      ),
      line("date", dayText(blank(read.date)), dayText(other.date)),
    ],
  };
}

// The host's own words for a bill whose date alone was left blank, alone or before the agent's.
const DATE_ONLY = /^Couldn't read: date(?:\.|$)/;

/** Not read cleanly, but only for its date: the host has no flag for it, only its sentence. */
const effectiveBill = (row: Pick<AvalonBillRow, "read" | "said">): AvalonBillRead => ({
  ...row.read,
  ...row.said,
  ...(row.said?.currency ? { currencyAssumed: undefined } : {}),
  ...(row.said?.paidBy ? { paymentStatus: "paid" as const } : {}),
});

const avalonBillNeedsDate = (
  row: Pick<AvalonBillRow, "state" | "readClean" | "wrongKind" | "problem" | "read" | "said">,
) =>
  row.state === "unreadable" &&
  row.readClean !== true &&
  row.wrongKind !== true &&
  DATE_ONLY.test(row.problem ?? "") &&
  blank(effectiveBill(row).date) === null &&
  blank(effectiveBill(row).vendor) !== null &&
  blank(effectiveBill(row).amount) !== null &&
  blank(effectiveBill(row).currency) !== null;

function avalonBillStateLabel(row: AvalonBillRow) {
  if (row.state === "kept" && row.expense?.state === "open") return AVALON_BILLS.state.keptToPay;
  if (avalonBillNeedsDate(row)) return AVALON_BILLS.state.needsDate;
  if (row.state === "duplicate")
    return AVALON_BILLS.state.duplicate(row.duplicateOf?.key ?? "", row.duplicateOf?.title ?? "");
  if (row.state !== "unreadable" || row.readClean !== true) return AVALON_BILLS.state[row.state];
  return row.check === "amount"
    ? AVALON_BILLS.state.checkAmount
    : row.check === "date"
      ? AVALON_BILLS.state.checkDate
      : AVALON_BILLS.state.check;
}

/** A kept or dropped bill is its expense now: that expense's figures, the bill's own number kept. */
function avalonBillExpenseFields(
  row: AvalonBillRow,
  categoryLabel: (category: string) => string = (category) => avalonCategoryLabel(category),
): ReadonlyArray<AvalonBillField> | null {
  const expense = row.expense;
  if ((row.state !== "kept" && row.state !== "dropped") || expense === undefined) return null;
  if (expense.amount === undefined && expense.date === undefined && expense.vendor === undefined)
    return null;
  const category = blank(expense.category);
  const day =
    expense.date ??
    (row.mail !== undefined && expense.state === "open" ? row.read.date : undefined);
  const money = (value: AvalonSignedMoney | undefined) =>
    value === undefined ? null : avalonMoneyText(value, true);
  return [
    { key: "vendor", label: AVALON_BILLS.field.vendor, value: blank(expense.vendor) },
    {
      key: "date",
      label: AVALON_BILLS.field.date,
      value: day === undefined ? null : dayOfYear.format(new Date(`${day}T00:00:00Z`)),
    },
    { key: "amount", label: AVALON_BILLS.field.amount, value: money(expense.amount) },
    { key: "tax", label: AVALON_BILLS.field.tax, value: money(expense.tax) },
    {
      key: "category",
      label: AVALON_BILLS.field.category,
      value: category === null ? null : categoryLabel(category),
    },
    { key: "number", label: AVALON_BILLS.field.number, value: blank(row.read.number) },
  ];
}

export function avalonBillRowView(
  row: AvalonBillRow,
  options: {
    readonly categoryLabel?: (category: string) => string;
    readonly skipped?: ReadonlyMap<string, string>;
    /** The reader's zone and locale; the device's when absent. */
    readonly zone?: string;
    readonly locale?: string;
    /** Its place in the batch from 1, which names a bill nothing was read off. */
    readonly position?: number;
  } = {},
): AvalonBillRowView {
  if (row.said && row.state !== "kept" && row.state !== "dropped")
    row = { ...row, read: effectiveBill(row) };
  const label = avalonBillStateLabel(row);
  const expenseFields = avalonBillExpenseFields(row, options.categoryLabel);
  const fields = expenseFields ?? avalonBillFields(row.read, options.categoryLabel);
  const currency = blank(effectiveBill(row).currency);
  const currencyNote =
    expenseFields === null && row.read.currencyAssumed === true && currency !== null
      ? AVALON_BILLS.currencyAssumed(currency)
      : null;
  const problem =
    row.state === "duplicate"
      ? (row.problem ?? null)
      : row.state !== "unreadable" ||
          row.problem === COULD_NOT_READ ||
          row.problem === LEGACY_COULD_NOT_READ
        ? null
        : avalonBillNeedsDate(row) && row.problem === "Couldn't read: date"
          ? AVALON_BILLS.needsDate
          : (row.problem ?? null);
  const vendor = fields.find((field) => field.key === "vendor")?.value ?? null;
  const amount = fields.find((field) => field.key === "amount")?.value ?? null;
  const details = fields
    .flatMap((field) =>
      field.value === null || field.key === "vendor" || field.key === "amount"
        ? []
        : [field.key === "tax" ? `${field.label} ${field.value}` : field.value],
    )
    .join(" · ");
  const keep = avalonBillKeepNow(row);
  const read = fields.flatMap((field) =>
    field.value === null ? [] : [`${field.label} ${field.value}`],
  );
  const mailLine =
    row.mail === undefined
      ? null
      : [
          AVALON_BILLS.fromMail(
            row.mail.from,
            formatAvalonWhen(new Date(row.mail.receivedAt), "date", {
              zone: options.zone,
              locale: options.locale,
            }),
          ),
          ...(row.mail.unconfirmed === true ? [AVALON_BILLS.senderUnconfirmed] : []),
        ].join(" ");
  return {
    key: row.sha256,
    row,
    file: row.file,
    picture: row.preview ?? row.file,
    pdf: avalonBillIsPdf(row.file),
    asFile: avalonBillAsFile(row.file),
    name:
      vendor !== null && amount !== null
        ? `${vendor}, ${amount}`
        : (row.name ??
          (options.position === undefined ? row.file.name : `Bill ${options.position}`)),
    label,
    tone: TONE[row.state],
    fields,
    vendor,
    amount,
    details,
    keep,
    compare: avalonBillCompare(row),
    currencyNote,
    problem,
    actions: actionsOf(row, keep),
    expense: row.expense === undefined ? null : { key: row.expense.key, rev: row.expense.rev },
    duplicateOf: row.duplicateOf?.key ?? null,
    skipped: options.skipped?.get(row.sha256) ?? null,
    mailLine,
    accessibilityLabel: [
      avalonBillName(row),
      label,
      ...read,
      ...(currencyNote === null ? [] : [currencyNote]),
      ...(problem === null ? [] : [problem]),
      ...(mailLine === null ? [] : [mailLine.slice(0, -1)]),
    ].join(". "),
  };
}

/** A batch's rows in order, each named apart from the others for its taps. */
export function avalonBillRowViews(
  rows: ReadonlyArray<AvalonBillRow>,
  options: Omit<NonNullable<Parameters<typeof avalonBillRowView>[1]>, "position"> = {},
): ReadonlyArray<AvalonBillRowView> {
  const views = rows.map((row, index) =>
    avalonBillRowView(row, { ...options, position: index + 1 }),
  );
  const named = new Map<string, number>();
  for (const view of views) named.set(view.name, (named.get(view.name) ?? 0) + 1);
  return views.map((view, index) =>
    (named.get(view.name) ?? 0) > 1 ? { ...view, name: `${view.name}, bill ${index + 1}` } : view,
  );
}

// A batch: its counts, its sentence, and the way to it from Expenses

export type AvalonBillCounts = AvalonBillBatchSummary["states"] & {
  /** Of `unreadable`: every figure read but the date. The host doesn't count these apart. */
  readonly date?: number;
};

type AvalonBillCountRow = Pick<
  AvalonBillRow,
  "state" | "readClean" | "wrongKind" | "problem" | "read"
>;

const avalonBillCounts = (rows: ReadonlyArray<AvalonBillCountRow>): AvalonBillCounts => {
  const count = (state: AvalonBillState) => rows.filter((row) => row.state === state).length;
  return {
    reading: count("reading"),
    read: count("read"),
    kept: count("kept"),
    dropped: count("dropped"),
    duplicate: count("duplicate"),
    unreadable: count("unreadable"),
    check: rows.filter((row) => row.state === "unreadable" && row.readClean === true).length,
    date: rows.filter(avalonBillNeedsDate).length,
  };
};

/** A batch's list: the host's counts when it sent them, its bills missing only a date from the rows. */
export function avalonBillReviewCounts(
  states: AvalonBillBatchSummary["states"] | null,
  rows: ReadonlyArray<AvalonBillCountRow>,
): AvalonBillCounts {
  if (states === null) return avalonBillCounts(rows);
  const date = rows.filter(avalonBillNeedsDate).length;
  return { ...states, date: Math.min(date, states.unreadable - (states.check ?? 0)) };
}

/**
 * "12 bills: 5 to keep, 1 looks like a duplicate, 3 kept." The host writes no line for this. Only
 * bills whose read has landed are counted as bills: a photo still being read may yet be cut into
 * several, so what is being read is said apart, and the count of bills never shrinks on its own.
 */
export function avalonBillBatchSentence(counts: AvalonBillCounts, bills: number) {
  const check = counts.check ?? 0;
  const date = counts.date ?? 0;
  const parts = [
    counts.read === 0 ? null : `${counts.read} to keep`,
    counts.duplicate === 0
      ? null
      : `${counts.duplicate} ${counts.duplicate === 1 ? "looks like a duplicate" : "look like duplicates"}`,
    counts.unreadable - check - date <= 0
      ? null
      : `${counts.unreadable - check - date} couldn't be read`,
    check === 0 ? null : `${check} ${check === 1 ? "needs" : "need"} a check`,
    date <= 0 ? null : date === 1 ? "1 needs its date" : `${date} need their date`,
    counts.kept === 0 ? null : `${counts.kept} kept`,
    counts.dropped === 0 ? null : `${counts.dropped} dropped`,
  ].filter((part) => part !== null);
  const settled = Math.max(0, bills - counts.reading);
  if (counts.reading > 0 && settled === 0) return `${counts.reading} being read.`;
  const total = settled === 1 ? "1 bill" : `${settled} bills`;
  const line =
    parts.length === 0
      ? `${total}.`
      : `${total}${counts.reading > 0 ? " so far" : ""}: ${parts.join(", ")}.`;
  return counts.reading === 0 ? line : `${line} ${counts.reading} more being read.`;
}

/** A batch with a bill read and not kept, a duplicate, or one that couldn't be read. */
const avalonBillBatchNeeds = (states: AvalonBillBatchSummary["states"]) =>
  states.read + states.duplicate + states.unreadable > 0;

export type AvalonBillBatchItem =
  | { readonly kind: "head"; readonly id: string; readonly label: string }
  | {
      readonly kind: "batch";
      readonly id: string;
      readonly batch: AvalonBillBatchSummary;
      readonly needs: boolean;
    };

/**
 * The batches as the host orders them, headed "Needs you" and then the rest when the ones that need
 * someone come first. An older host pages newest first only: then no headings, each row still marked.
 */
export function avalonBillBatchItems(
  batches: ReadonlyArray<AvalonBillBatchSummary>,
): ReadonlyArray<AvalonBillBatchItem> {
  const rows = batches.map((batch): AvalonBillBatchItem => ({
    kind: "batch",
    id: batch.batchId,
    batch,
    needs: avalonBillBatchNeeds(batch.states),
  }));
  const split = rows.findIndex((row) => row.kind === "batch" && !row.needs);
  const ordered =
    split === -1 || rows.slice(split).every((row) => row.kind === "batch" && !row.needs);
  if (!ordered || split === 0) return rows;
  const needs: AvalonBillBatchItem = {
    kind: "head",
    id: "head:needs",
    label: AVALON_BILLS.needsYou,
  };
  if (split === -1) return [needs, ...rows];
  const rest: AvalonBillBatchItem = { kind: "head", id: "head:rest", label: AVALON_BILLS.theRest };
  return [needs, ...rows.slice(0, split), rest, ...rows.slice(split)];
}

/** A bill's name in its batch, as the host's card says it ("Photo 3 · bill 2 of 3"), else its file's. */
export const avalonBillName = (row: Pick<AvalonBillRow, "name" | "file">) =>
  row.name ?? row.file.name;

/** The bills "Read the unread again" asks for: each one whose own Read again is offered. */
export const avalonBillsUnreadAgain = (views: ReadonlyArray<AvalonBillRowView>) =>
  views.filter((view) => view.actions.includes("readAgain"));

/** Keep all is offered while at least one bill was read cleanly and is still a suggestion. */
export const avalonBillsCanKeepAll = (
  counts: AvalonBillCounts,
  rows?: ReadonlyArray<Pick<AvalonBillRow, "state" | "mail">>,
) =>
  counts.read > 0 &&
  (rows === undefined ||
    rows.some((row) => row.state === "read" && row.mail?.unconfirmed !== true));

/**
 * Every batch, newest first, on Work's pager: Earlier reads the host's next page. The host sends
 * no total or change number for batches, so `changes` stands in for the number and the rows held
 * are the total.
 */
export function createAvalonBillBatchesList(options: {
  readonly read: (
    cursor: number | undefined,
  ) => Promise<AtomCommandResult<AvalonBillsListResult, unknown>>;
  /** Rises whenever the batches may have changed. */
  readonly changes: () => number;
  readonly onChange: (state: AvalonPagedListState<AvalonBillBatchSummary>) => void;
}) {
  return createAvalonPagedList<AvalonBillBatchSummary>({
    idOf: (batch) => batch.batchId,
    onChange: options.onChange,
    read: async (page) => {
      const seq = options.changes();
      return mapPage(
        await options.read(page.cursor === undefined ? undefined : Number(page.cursor)),
        (value) => ({
          rows: value.batches,
          total: value.batches.length,
          nextCursor: value.next === undefined ? null : String(value.next),
          seq,
        }),
      );
    },
  });
}

/** After Keep all: how many were kept, and each skipped bill's reason by its file. */
export function avalonBillsKeptAll(result: AvalonBillsKeepReadResult) {
  const kept = result.kept.length;
  const check = result.skipped.filter((one) => one.check === true).length;
  const other = result.skipped.length - check;
  const said =
    kept === 0 ? "None were kept." : kept === 1 ? "Kept 1 expense." : `Kept ${kept} expenses.`;
  const left = [
    check === 0 ? null : `${check} ${check === 1 ? "needs" : "need"} a check`,
    other === 0
      ? null
      : check === 0
        ? other === 1
          ? "1 wasn't"
          : `${other} weren't`
        : other === 1
          ? "1 other wasn't"
          : `${other} others weren't`,
  ].filter((part) => part !== null);
  return {
    said: left.length === 0 ? said : `${said} ${left.join(" and ")}: why is on each.`,
    skipped: new Map(result.skipped.map((one) => [one.sha256, one.why])),
  };
}

// The card in chat

export interface AvalonBillBatchCardView {
  readonly orgId: AvalonOrgId;
  readonly batchId: string;
  /** The host's own sentence, the same an older app shows. */
  readonly text: string;
  readonly reading: boolean;
  /** "12 of 50" while Avalon reads; null once done, and while reading waits (`text` says so). */
  readonly progress: string | null;
  /** One line per currency, categories as the host named and ordered them. */
  readonly totals: ReadonlyArray<string>;
  /** "Photo 3, bill 2: no date printed.", at most five. */
  readonly needs: ReadonlyArray<string>;
  readonly needsMore: string | null;
  /** The clean set as the host drew it, sent back as is with Keep; null from an older host. */
  readonly keepable: { readonly count: number; readonly revision: string } | null;
}

const decodeCard = Schema.decodeUnknownOption(AvalonBillBatchCard);

/** A bare decimal the host added up, in its currency's own format; as sent when it won't read. */
function avalonBillCardAmount(amount: string, currency: string) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount);
  const { decimals } = avalonCurrency(currency);
  const fraction = match?.[3] ?? "";
  if (match === null || fraction.length > decimals) return `${amount} ${currency}`;
  const minor = BigInt(`${match[2]}${fraction.padEnd(decimals, "0")}`);
  return formatAvalonMoney(match[1] === "-" ? -minor : minor, currency, { minus: "−" });
}

export function avalonBillBatchCardView(widget: AvalonWidget): AvalonBillBatchCardView | null {
  if (widget.type !== AVALON_BILL_BATCH_CARD) return null;
  const card = decodeCard(widget.state);
  if (Option.isNone(card)) return null;
  const {
    text,
    status,
    done,
    total,
    batchId,
    pausedUntil,
    totals,
    needs,
    needsMore,
    notes,
    said,
    saidMore,
    keepable,
  } = card.value;
  return {
    orgId: widget.orgId,
    batchId,
    text,
    reading: status === "reading",
    progress:
      status === "reading" && pausedUntil === undefined
        ? `${Math.min(done, total)} of ${total}`
        : null,
    totals: (totals ?? []).flatMap((group) =>
      group.categories.length === 0
        ? []
        : [
            group.categories
              .map((one) => `${one.category} ${avalonBillCardAmount(one.amount, group.currency)}`)
              .join(" · "),
          ],
    ),
    needs: [
      ...(notes ?? []),
      ...(said ?? []),
      ...(saidMore ? [saidMore] : []),
      ...(needs ?? []).map((one) => `${one.name}: ${one.reason}`),
    ],
    needsMore:
      needsMore === undefined || needsMore === 0 ? null : AVALON_BILLS.card.more(needsMore),
    keepable:
      keepable === undefined ? null : { count: keepable.count, revision: keepable.revision },
  };
}

/**
 * The card's buttons for this viewer: Review for whoever reviews bills, Keep once reading is done
 * and the host drew a clean set. The host decides again on the tap.
 */
export function avalonBillCardButtons(
  card: AvalonBillBatchCardView,
  viewer: {
    /** The owner or a co-owner; unknown counts as one, as Review always has. */
    readonly ownerLevel: boolean;
    /** This device may keep bills. */
    readonly canKeep: boolean;
  },
) {
  const count = card.keepable?.count ?? 0;
  return {
    keep:
      viewer.ownerLevel && viewer.canKeep && !card.reading && count > 0
        ? AVALON_BILLS.card.keep(count)
        : null,
    review: viewer.ownerLevel,
  };
}

const keepReadChanged = (cause: unknown) =>
  typeof cause === "object" &&
  cause !== null &&
  "_tag" in cause &&
  cause._tag === "AvalonBillsKeepReadChanged";

/** One Keep tap from the card: kept, refused as stale by the host's tag, or failed in the usual words. */
export async function avalonBillCardKeep(input: {
  readonly online: () => boolean;
  readonly send: () => Promise<AtomCommandResult<unknown, unknown>>;
}): Promise<
  { readonly _tag: "kept" } | { readonly _tag: "stale" | "failed"; readonly text: string }
> {
  let stale = false;
  const outcome = await avalonListSend({
    online: input.online,
    send: async () => {
      const result = await input.send();
      // The tag is gone once the failure is put in words: read it first.
      if (AsyncResult.isFailure(result)) stale = keepReadChanged(squashAtomCommandFailure(result));
      return result;
    },
  });
  if (outcome.ok) return { _tag: "kept" };
  return stale
    ? { _tag: "stale", text: AVALON_BILLS.card.stale }
    : { _tag: "failed", text: outcome.problem };
}

/**
 * The agent bills are added with, as the host's `billReader` picks it: the live Finance agent,
 * else the Chief of staff, else the first live agent.
 */
export function avalonBillReader<
  Lead extends { readonly domain: string; readonly retired?: unknown },
>(leads: ReadonlyArray<Lead>): Lead | null {
  const live = leads.filter((lead) => lead.retired === undefined);
  return (
    live.find((lead) => lead.domain === "finance") ??
    live.find((lead) => lead.domain === "chief-of-staff") ??
    live[0] ??
    null
  );
}

/** What is known of the agent that reads bills. A read that failed is not one still on its way. */
export type AvalonBillReaderState<Lead> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown; readonly retrying: boolean }
  /** The company has no agent to read them. */
  | { readonly _tag: "none" }
  | { readonly _tag: "ready"; readonly reader: Lead };

/** The reader the company's agents name; the last answer stands while a later read fails. */
export function avalonBillReaderState<
  Lead extends { readonly domain: string; readonly retired?: unknown },
>(
  result: AsyncResult.AsyncResult<{ readonly leads: ReadonlyArray<Lead> }, unknown>,
): AvalonBillReaderState<Lead> {
  const value = Option.getOrNull(AsyncResult.value(result));
  if (value !== null) {
    const reader = avalonBillReader(value.leads);
    return reader === null ? { _tag: "none" } : { _tag: "ready", reader };
  }
  return AsyncResult.isFailure(result)
    ? { _tag: "failed", cause: result.cause, retrying: result.waiting }
    : { _tag: "loading" };
}

// Fix and keep: a bill not read cleanly, finished by the person

export interface AvalonBillFixDraft {
  readonly paidPersonally?: true;
  readonly paymentStatus?: AvalonBillRead["paymentStatus"];
  readonly vendor: string;
  /** `YYYY-MM-DD`, or empty. */
  readonly date: string;
  /** As typed: a code or symbol typed with it names its own currency. */
  readonly amount: string;
  readonly currency: string;
  readonly tax: string;
  /** One of the list's categories as stored, or empty. */
  readonly category: string;
  readonly number: string;
}

/** Every figure read in its place, a blank left empty; the currency read, else the company's. */
export function avalonBillFixStart(
  row: Pick<AvalonBillRow, "read" | "said">,
  home: string,
  categories: ReadonlyArray<string>,
): AvalonBillFixDraft {
  const read = effectiveBill(row);
  return {
    ...(row.said?.paidBy ? { paidPersonally: true as const } : {}),
    ...(read.paymentStatus ? { paymentStatus: read.paymentStatus } : {}),
    vendor: blank(read.vendor) ?? "",
    date: blank(read.date) ?? "",
    amount: blank(read.amount) ?? "",
    currency: blank(read.currency) ?? home,
    tax: blank(read.tax) ?? "",
    category:
      categories.find((one) => one.toLowerCase() === read.category?.trim().toLowerCase()) ??
      row.said?.category ??
      "",
    number: blank(read.number) ?? "",
  };
}

const NEEDED = ["vendor", "date", "amount"] as const;

/** The figures a kept bill must have that are still empty, to mark as needed. */
export const avalonBillFixNeeds = (draft: AvalonBillFixDraft) =>
  NEEDED.filter((key) => draft[key].trim() === "");

/** One line under the bill's picture naming what the reader left empty; null when nothing is. */
export function avalonBillFixStillNeeded(needs: ReadonlyArray<(typeof NEEDED)[number]>) {
  const words = needs.map((key) => AVALON_BILLS.fix.need[key]);
  if (words.length === 0) return null;
  const last = words.at(-1);
  const list = words.length === 1 ? last : `${words.slice(0, -1).join(", ")} and ${last}`;
  return `Still needed: ${list}.`;
}

/** The field the form opens on: the first one still needed, else none. */
export const avalonBillFixFirstNeed = (draft: AvalonBillFixDraft) =>
  avalonBillFixNeeds(draft)[0] ?? null;

/** A field a refusal of the form is about, so it is shown beside that field. */
export type AvalonBillFixField = (typeof NEEDED)[number] | "tax" | "paymentStatus";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A figure as the host reads one off a bill: a plain number in its currency. */
const plainFigure = (minor: number, currency: string) =>
  formatAvalonMoney(minor, currency, { bare: true, cents: "always" });

export const avalonLocalBillFix = (
  draft: AvalonBillFixDraft,
  locale?: string,
): AvalonBillFixDraft => ({
  ...draft,
  amount: avalonLocalFigure(draft.amount, locale),
  tax: avalonLocalFigure(draft.tax, locale),
});

/** The figures the host keeps the bill with, or the first one to fix. */
export function avalonBillFixInput(
  draft: AvalonBillFixDraft,
  locale?: string,
):
  | { readonly ok: true; readonly entered: AvalonBillRead }
  | { readonly ok: false; readonly field: AvalonBillFixField; readonly problem: string } {
  const { problem } = AVALON_BILLS.fix;
  const refuse = (field: AvalonBillFixField) => ({
    ok: false as const,
    field,
    problem: problem[field],
  });
  const vendor = draft.vendor.replace(/\s+/gu, " ").trim().slice(0, 200);
  if (vendor === "") return refuse("vendor");
  if (!DAY.test(draft.date.trim())) return refuse("date");
  const amount = parseAvalonMoney(draft.amount, draft.currency, { locale });
  if ("error" in amount && amount.reason !== "invalid")
    return { ...refuse("amount"), problem: amount.error };
  if (!("money" in amount) || amount.money.minor === 0) return refuse("amount");
  const { currency } = amount.money;
  const tax = draft.tax.trim() === "" ? null : parseAvalonMoney(draft.tax, currency, { locale });
  if (tax && "error" in tax && tax.reason !== "invalid")
    return { ...refuse("tax"), problem: tax.error };
  if (
    tax !== null &&
    (!("money" in tax) ||
      tax.money.currency !== currency ||
      !avalonBillTaxFits(amount.money.minor, tax.money.minor))
  )
    return refuse("tax");
  if (!draft.paymentStatus || draft.paymentStatus === "unknown") return refuse("paymentStatus");
  const number = blank(draft.number);
  return {
    ok: true,
    entered: {
      paymentStatus: draft.paymentStatus,
      vendor,
      date: draft.date.trim(),
      amount: plainFigure(amount.money.minor, currency),
      currency,
      ...(tax === null || !("money" in tax) ? {} : { tax: plainFigure(tax.money.minor, currency) }),
      ...(draft.category === "" ? {} : { category: draft.category }),
      ...(number === null ? {} : { number: number.slice(0, 200) }),
    },
  };
}

/** The currencies a bill's form offers: the company's, and the one read off the bill. */
export const avalonBillCurrencies = (home: string, read?: string) =>
  read === undefined || read === "" || read === home ? [home] : [home, read];
