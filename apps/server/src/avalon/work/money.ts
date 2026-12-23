import { capText } from "../text.ts";
import {
  formatAvalonMoney,
  isAvalonCurrency,
  AvalonChatError,
  avalonCurrency,
  type AvalonCurrencyRate,
  type AvalonMoney,
  type AvalonMoneyAbout,
  parseAvalonMoney,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { fixedPointRate } from "./rateText.ts";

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
): { readonly money: AvalonMoney } | { readonly error: AvalonChatError } => {
  const read = parseAvalonMoney(text, fallback);
  if (!("money" in read)) return { error: invalid(read.error) };
  return read.money.minor < 0 && !refund
    ? { error: invalid(`${capText(text, 40)} is below zero; only an expense can be, as a refund.`) }
    : read;
};

/** For people and models: `₹4,20,000.00`, every minor digit. */
export const formatMoney = (money: AvalonMoney) => formatMinor(BigInt(money.minor), money.currency);

/** Exact minor units of any size, `-₹1,200.50` below zero; never through a float. */
export const formatMinor = (minor: bigint, currency: string) =>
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

/**
 * Totals in several currencies as one estimate in `home` at the owner's `rates`, summed exactly
 * and rounded once to a whole unit; currencies with no rate are named in `missing`. Undefined for
 * one currency, or when no currency could be counted. Never fetches or invents a rate. An amount
 * with `charged`, what its bank line took in `home` on its day, counts at that instead.
 */
export const aboutTotal = (
  totals: ReadonlyArray<AvalonMoney & { readonly charged?: AvalonMoney }>,
  home: string,
  rates: ReadonlyArray<AvalonCurrencyRate>,
): AvalonMoneyAbout | undefined => {
  if (new Set(totals.map((one) => one.currency)).size < 2) return undefined;
  const homeDigits = currencyDigits(home);
  // Billionths of a home minor unit: a six-place rate on a 3-decimal currency stays whole.
  const scale = 10n ** 9n;
  let sum = 0n;
  let counted = 0;
  const missing: Array<string> = [];
  for (const one of totals) {
    const money = one.charged?.currency === home ? one.charged : one;
    if (money.currency === home) {
      sum += BigInt(money.minor) * scale;
      counted += 1;
      continue;
    }
    const micros = fixedPointRate(
      rates.find((one) => one.currency === money.currency)?.rate ?? "",
      6,
    );
    if (micros === undefined || micros === 0n) {
      missing.push(money.currency);
      continue;
    }
    const shift = homeDigits - currencyDigits(money.currency) + 3;
    sum += BigInt(money.minor) * micros * 10n ** BigInt(shift);
    counted += 1;
  }
  if (counted === 0) return undefined;
  const unit = scale * 10n ** BigInt(homeDigits);
  const size = sum < 0n ? -sum : sum;
  const whole = (size * 2n + unit) / (unit * 2n);
  const minor = (sum < 0n ? -whole : whole) * 10n ** BigInt(homeDigits);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < -BigInt(Number.MAX_SAFE_INTEGER))
    return undefined;
  return { home, total: { minor: Number(minor), currency: home }, missing };
};

/** The calendar day an instant falls on in `zone`. */
export const dayIn = (ms: number, zone: string) =>
  DateTime.formatIsoDate(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));
/** An instant as `zone`'s own clock reads it, with its offset: `2026-12-05T00:16:00.000+14:00`. */
export const timeIn = (ms: number, zone: string) =>
  DateTime.formatIsoOffset(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));

/** `2026-11` from a day. */
export const monthOf = (day: string) => day.slice(0, 7);
/**
 * The financial year a day falls in, the year starting in `startMonth`: from April, 2026-04-01 to
 * 2027-03-31 is `FY2026-27`; from January, 2026 is `FY2026`. Every caller passes its company's.
 */
export const financialYearOf = (day: string, startMonth = 4) => {
  const year = Number.parseInt(day.slice(0, 4), 10);
  const start = Number.parseInt(day.slice(5, 7), 10) >= startMonth ? year : year - 1;
  return startMonth === 1
    ? `FY${start}`
    : `FY${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};
/** The first day of the financial year `financialYearOf` named. */
export const financialYearStart = (year: string, startMonth: number) =>
  `${year.slice(2, 6)}-${String(startMonth).padStart(2, "0")}-01`;
/** The month `count` months after `month` (`2026-11`), negative for earlier. */
export const shiftMonth = (month: string, count: number) => {
  const index =
    Number.parseInt(month.slice(0, 4), 10) * 12 + Number.parseInt(month.slice(5, 7), 10) - 1;
  const next = index + count;
  return `${Math.floor(next / 12)}-${String((next % 12) + 1).padStart(2, "0")}`;
};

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

/** An invoice dated after its own due day, as days in the owner's zone. */
export const issuedAfterDue = (dateAt: number | null, dueAt: number | null, zone: string) => {
  if (dateAt === null || dueAt === null) return undefined;
  const [issued, due] = [dayIn(dateAt, zone), dayIn(dueAt, zone)];
  return issued > due
    ? `An invoice issued ${issued} can't fall due ${due}, before it. Check the dates, or pass confirmed true if they are right.`
    : undefined;
};
