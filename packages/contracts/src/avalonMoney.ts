import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonTrimmedText,
} from "./avalonChat.ts";

/**
 * Money and the typed pieces of a list entry. Amounts are integer minor units (paise for INR)
 * with an ISO 4217 code: never floats, never summed across currencies, never by a model.
 */

export const AvalonCurrency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));
export type AvalonCurrency = typeof AvalonCurrency.Type;
/** Every amount and every total. `minor` is a safe integer: 4.2 lakh rupees is 42000000. */
export const AvalonMoney = Schema.Struct({
  minor: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  currency: AvalonCurrency,
});
export type AvalonMoney = typeof AvalonMoney.Type;
/** A balance, a net, a refund or a total refunds lowered: below zero is owed, overdrawn or back. */
export const AvalonSignedMoney = Schema.Struct({
  minor: Schema.Int.check(
    Schema.isBetween({ minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
  ),
  currency: AvalonCurrency,
});
export type AvalonSignedMoney = typeof AvalonSignedMoney.Type;
/** One figure per currency, home first, then by code; an empty list is nothing. */
export const AvalonMoneyTotals = Schema.Array(AvalonSignedMoney);
export type AvalonMoneyTotals = typeof AvalonMoneyTotals.Type;
/** A built-in list (`work`, `clients`, `expenses`) or one defined in chat. */
export const AvalonListId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,39}$/));
export type AvalonListId = typeof AvalonListId.Type;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const AvalonDayShape = Schema.String.check(Schema.isPattern(ISO_DAY));

const isFourDigitCalendarDay = (value: string) => {
  const match = ISO_DAY.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
};
/** A real calendar day as YYYY-MM-DD from year 1000: `Date.parse` takes 30 February as 2 March. */
export const isCalendarDay = (value: string) => value[0] !== "0" && isFourDigitCalendarDay(value);

/** Some wire contracts already accept the full four-digit year range. */
export const AvalonFourDigitDay = AvalonDayShape.check(
  Schema.makeFilter(isFourDigitCalendarDay, { expected: "a real YYYY-MM-DD calendar date" }),
);

/** An ISO day or time as epoch ms, NaN unless it parses and its day is real. */
export const calendarTimeMillis = (value: string) =>
  isCalendarDay(value.slice(0, 10)) &&
  (value.length === 10 || value[10] === "T" || value[10] === " ")
    ? Date.parse(value)
    : Number.NaN;
/** A calendar day in the owner's time zone. */
export const AvalonDay = AvalonDayShape.check(
  Schema.makeFilter(isCalendarDay, { expected: "a real YYYY-MM-DD calendar date" }),
);
export type AvalonDay = typeof AvalonDay.Type;
/**
 * Totals in more than one currency as one figure in `home`: an estimate, never an exact figure.
 * `missing` has no rate and is left out of `total`. Once the host holds reference rates for it,
 * `basis` says whose rates it used (a person's, the reference's, or both) and `asOf` the oldest
 * reference day among them; absent, every rate is one a person typed, as on older hosts.
 */
export const AvalonMoneyAbout = Schema.Struct({
  home: AvalonCurrency,
  total: AvalonSignedMoney,
  missing: Schema.Array(AvalonCurrency),
  basis: Schema.optional(Schema.Literals(["mine", "reference", "mixed"])),
  asOf: Schema.optional(AvalonDay),
});
export type AvalonMoneyAbout = typeof AvalonMoneyAbout.Type;

/**
 * When a repeating entry closes, Avalon creates the next one, once: a month, a quarter or a year
 * after its date (the same day of the month, or the month's last), or every `days` days.
 */
export const AvalonRepeatRule = Schema.Union([
  Schema.Struct({ every: Schema.Literals(["month", "quarter", "year"]) }),
  Schema.Struct({
    every: Schema.Literal("days"),
    days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 366 })),
  }),
]);
export type AvalonRepeatRule = typeof AvalonRepeatRule.Type;

/**
 * A file kept on an entry: one sent in chat, readable by whoever may read that chat. Once that
 * chat is cleared it has no chat or message, and opens for the people it opened for then
 * (`avalon_kept_file_readers`).
 */
export const AvalonFileRef = Schema.Struct({
  attachmentId: TrimmedNonEmptyString,
  name: AvalonTrimmedText,
  mimeType: Schema.String,
  chatId: Schema.optional(AvalonChatId),
  messageId: Schema.optional(AvalonMessageId),
});
export type AvalonFileRef = typeof AvalonFileRef.Type;

/** A field of a defined list, by the key its definition gives it. */
export const AvalonListFieldKey = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9]{0,39}$/));
export type AvalonListFieldKey = typeof AvalonListFieldKey.Type;

/** A list field's stored value: text, a choice or a day; files and people as ids; money. */
export const AvalonFieldValue = Schema.Union([
  Schema.String,
  Schema.Array(Schema.String),
  AvalonMoney,
]);
export type AvalonFieldValue = typeof AvalonFieldValue.Type;

/** Money paid against an entry that is paid over time. A voided one stays in the history and counts for nothing. */
/**
 * The receipt for a payment: Avalon's receipt entry, or only the number another system gave it,
 * kept in the payment's note, until a receipt is made for it (`key` and `document` then null).
 */
export const AvalonPaymentReceipt = Schema.Struct({
  key: Schema.NullOr(TrimmedNonEmptyString),
  number: Schema.NullOr(TrimmedNonEmptyString),
  receivedOn: AvalonDay,
  amount: AvalonMoney,
  /** The receipt's PDF, a doc. */
  document: Schema.NullOr(TrimmedNonEmptyString),
});
export type AvalonPaymentReceipt = typeof AvalonPaymentReceipt.Type;
/**
 * Where a payment came from: a line of a bank statement the owner confirmed; a person's word, by
 * their own tap or by an agent acting on their message (`agentId`); an agent with no one's word
 * behind its turn; or `recorded`, written here some other way (an import, Avalon itself).
 */
export const AvalonPaymentSource = Schema.Union([
  Schema.TaggedStruct("statement", {}),
  Schema.TaggedStruct("person", {
    personId: AvalonPersonId,
    agentId: Schema.optionalKey(AvalonAgentId),
  }),
  Schema.TaggedStruct("agent", { agentId: AvalonAgentId }),
  Schema.TaggedStruct("recorded", {}),
]);
export type AvalonPaymentSource = typeof AvalonPaymentSource.Type;
/**
 * How far Avalon sees the bank: the last day of the unbroken run of bank statements the owner
 * confirmed, or null when none is confirmed. Avalon can't tell what reached the bank after it.
 */
export const AvalonBankKnown = Schema.Struct({ through: Schema.NullOr(AvalonDay) });
export type AvalonBankKnown = typeof AvalonBankKnown.Type;
export const AvalonPayment = Schema.Struct({
  creditNote: Schema.optionalKey(Schema.Struct({ key: Schema.String, number: Schema.String })),
  splitCredit: Schema.optionalKey(Schema.String),
  appliedCredit: Schema.optionalKey(Schema.String),
  /** Set from a client's credit; voided, it went back to that credit rather than being taken back. */
  fromCredit: Schema.optionalKey(Schema.Literal(true)),
  /** The payment this one replaced. */
  corrects: Schema.optionalKey(Schema.String),
  paymentId: TrimmedNonEmptyString,
  amount: AvalonMoney,
  received: Schema.optionalKey(AvalonMoney),
  rate: Schema.optionalKey(Schema.String),
  paidOn: AvalonDay,
  note: Schema.String,
  recordedAt: IsoDateTime,
  voidedAt: Schema.NullOr(IsoDateTime),
  /** Tax the client deducted at source (TDS), recorded so the invoice settles; not money in. */
  withheld: Schema.optionalKey(Schema.Literal(true)),
  /** Absent from older servers; `null` when it has no receipt yet (make one with makeReceipt). */
  receipt: Schema.optionalKey(Schema.NullOr(AvalonPaymentReceipt)),
  /** Absent from older servers. */
  source: Schema.optionalKey(AvalonPaymentSource),
});
export type AvalonPayment = typeof AvalonPayment.Type;
