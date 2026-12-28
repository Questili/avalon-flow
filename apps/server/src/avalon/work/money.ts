import { capText } from "../text.ts";
import {
  formatAvalonMoney,
  isAvalonCurrency,
  AvalonChatError,
  avalonCurrency,
  type AvalonMoney,
  type AvalonNumberFormat,
  parseAvalonMoney,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/**
 * Exact money: integer minor units per ISO currency, parsed, summed and grouped in code with
 * BigInt arithmetic. Nothing here uses a float, and no total ever mixes two currencies.
 */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export const isCurrency = isAvalonCurrency;

/** Minor units per major one, as a power of ten: 2 for INR and USD, 0 for JPY, 3 for KWD. */
export const currencyDigits = (currency: string) => avalonCurrency(currency).decimals;

/** A spoken or written amount in minor units, in the currency it names else `fallback`. */
export const parseAmount = (
  text: string,
  fallback: string,
  refund = false,
  format?: AvalonNumberFormat,
): { readonly money: AvalonMoney } | { readonly error: AvalonChatError } => {
  const read = parseAvalonMoney(text, fallback, format);
  if (!("money" in read)) return { error: invalid(read.error) };
  return read.money.minor < 0 && !refund
    ? { error: invalid(`${capText(text, 40)} is below zero; only an expense can be, as a refund.`) }
    : read;
};

/** Tool numbers are JSON decimals. In text, a single dot can also introduce a three-place
 * fraction, including when the agent names a currency other than the company's. */
export const parseAgentAmount = (value: unknown, fallback: string, refund = false) => {
  if (typeof value !== "number" && typeof value !== "string")
    return { error: invalid("Give an amount as a number or text.") };
  const text = String(value);
  if (typeof value === "number") return parseAmount(text, fallback, refund, { decimalMark: "." });
  if (/^[^.,]*\.\d{3}[^.,]*$/u.test(text)) {
    const exact = parseAmount(text, fallback, refund, { decimalMark: "." });
    if ("money" in exact && currencyDigits(exact.money.currency) === 3) return exact;
  }
  return parseAmount(text, fallback, refund);
};

/** For people and models: `₹4,20,000.00`, every minor digit. */
export const formatMoney = (money: AvalonMoney) => formatMinor(BigInt(money.minor), money.currency);

/** Exact minor units of any size, `-₹1,200.50` below zero; never through a float. */
const formatMinor = (minor: bigint, currency: string) =>
  formatAvalonMoney(minor, currency, { cents: "always" });

/** A line people read: `₹4,20,000`, with paise only when there are some. */
export const formatMoneyPlain = (money: AvalonMoney) =>
  formatAvalonMoney(money.minor, money.currency);

/**
 * One exact total per currency, a refund taking its part off: the home currency first, then by
 * code. Refuses a total past a safe integer either side of zero.
 */
export const addUp = (amounts: Iterable<AvalonMoney>, home: string): ReadonlyArray<AvalonMoney> => {
  const sums = new Map<string, bigint>();
  for (const amount of amounts)
    sums.set(amount.currency, (sums.get(amount.currency) ?? 0n) + BigInt(amount.minor));
  return [...sums]
    .toSorted(([a], [b]) => (a === b ? 0 : a === home ? -1 : b === home ? 1 : a < b ? -1 : 1))
    .map(([currency, minor]) => {
      if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < -BigInt(Number.MAX_SAFE_INTEGER))
        throw new RangeError(`A ${currency} total is out of range`);
      return { minor: Number(minor), currency };
    });
};

/** The calendar day an instant falls on in `zone`. */
export const dayIn = (ms: number, zone: string) =>
  DateTime.formatIsoDate(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));
/** An instant as `zone`'s own clock reads it, with its offset: `2026-12-05T00:16:00.000+14:00`. */
export const timeIn = (ms: number, zone: string) =>
  DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));

const CHECK_IT = "Check it, or pass confirmed true if it is right.";
const EMPTY_LIST_MAJOR = 10_000_000n;

/**
 * Why an amount an agent or an import is about to save reads like a slip: over a thousand times
 * the largest counted entry of its list in its currency, or with none there, over 10 million in
 * the home currency.
 */
export const farAbove = (
  listName: string,
  money: AvalonMoney,
  largest: bigint,
  home: string,
): string | undefined => {
  if (money.minor < 0) return undefined;
  const size = BigInt(money.minor);
  if (largest > 0n)
    return size > largest * 1_000n
      ? `${formatMoney(money)} is far above anything in ${listName} (largest ${formatMinor(largest, money.currency)}). ${CHECK_IT}`
      : undefined;
  return money.currency === home && size > EMPTY_LIST_MAJOR * 10n ** BigInt(currencyDigits(home))
    ? `${formatMoney(money)} is far above what ${listName} holds so far. ${CHECK_IT}`
    : undefined;
};
