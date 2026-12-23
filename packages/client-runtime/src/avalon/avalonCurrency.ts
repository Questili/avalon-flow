// oxlint-disable effecttsgo/global-date -- Pure view helpers format a rate's day for React render, outside an Effect runtime.
import { avalonImpliedRate, avalonRateShown, avalonWhenFormat } from "@t3tools/contracts";
import type { AvalonCurrencyRate, AvalonMoney } from "@t3tools/contracts";

import { avalonMinorDigits, avalonMoneyText } from "./avalonLists.ts";

/** The rates the owner set and the currency estimates are in. Absent until the profile loads. */
export interface AvalonRates {
  readonly home: string;
  readonly rates: ReadonlyArray<AvalonCurrencyRate>;
  /** The host's newest reference rates: only `avalonRowEstimate` reads them, never a total. */
  readonly reference?: ReadonlyArray<AvalonCurrencyRate>;
}

const RATE = /^(\d{1,7})(?:\.(\d{1,6}))?$/;
const MICROS = 1_000_000n;

/** A rate as millionths of a home unit per foreign unit; null unless it is a rate above zero. */
export function avalonRateMicros(text: string): bigint | null {
  const found = RATE.exec(text.trim().replace(/,/g, ""));
  if (found === null) return null;
  const micros = BigInt(found[1]!) * MICROS + BigInt((found[2] ?? "").padEnd(6, "0"));
  return micros > 0n ? micros : null;
}

const avalonRateFor = (rates: AvalonRates, currency: string): AvalonCurrencyRate | null =>
  rates.rates.find((one) => one.currency === currency) ?? null;

/** Exact parts of a home minor unit: a six-place rate on a 3-decimal currency stays whole. */
const EXACT = 1_000_000_000n;

/** `money` at `rate` in `EXACT` parts of a home minor unit, unrounded. */
function exactAt(money: AvalonMoney, rate: string, home: string): bigint | null {
  const micros = avalonRateMicros(rate);
  if (micros === null) return null;
  const shift = avalonMinorDigits(home) - avalonMinorDigits(money.currency) + 3;
  return BigInt(money.minor) * micros * 10n ** BigInt(shift);
}

/** Rounded once, half away from zero as the host does, to a minor unit or a `whole` major one. */
function rounded(exact: bigint, home: string, whole: boolean): AvalonMoney | null {
  const step = whole ? 10n ** BigInt(avalonMinorDigits(home)) : 1n;
  const unit = EXACT * step;
  const size = ((exact < 0n ? -exact : exact) * 2n + unit) / (unit * 2n);
  const minor = Number(size * step);
  if (!Number.isSafeInteger(minor)) return null;
  return { minor: exact < 0n && minor !== 0 ? -minor : minor, currency: home };
}

/** `money` in the home currency at `rate`, rounded to the nearest minor unit, or `whole` one. */
export function avalonConvert(
  money: AvalonMoney,
  rate: string,
  home: string,
  whole = false,
): AvalonMoney | null {
  const exact = exactAt(money, rate, home);
  return exact === null ? null : rounded(exact, home, whole);
}

export interface AvalonEstimate {
  /** "about ₹5,05,500". */
  readonly text: string;
  /** "At ₹84.25 per $1, as of 10 Nov 2026." */
  readonly basis: string;
  readonly money: AvalonMoney;
}

const dayFormat = avalonWhenFormat("dateYear", { zone: "UTC" });
/** "Nov 10, 2026" for a rate's `YYYY-MM-DD` day. */
export const avalonRateDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));

/** "₹84.25 per $1, as of 10 Nov 2026". */
export function avalonRateLine(rate: AvalonCurrencyRate, home: string): string {
  const unit = avalonMoneyText({
    minor: 10 ** avalonMinorDigits(rate.currency),
    currency: rate.currency,
  });
  const value = rate.rate.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return `${avalonMoneyText({ minor: 0, currency: home }).replace(/[\d.,\s]+$/, "")}${value} per ${unit}, as of ${avalonRateDay(rate.asOf)}`;
}

/** "about ₹x" beside a foreign amount; null in the home currency or with no rate for it. */
export function avalonEstimate(
  money: AvalonMoney,
  rates: AvalonRates | null,
): AvalonEstimate | null {
  if (rates === null || money.currency === rates.home) return null;
  const rate = avalonRateFor(rates, money.currency);
  if (rate === null) return null;
  // An estimate never shows paise: it is about, not to the paisa.
  const converted = avalonConvert(money, rate.rate, rates.home, true);
  if (converted === null) return null;
  return {
    text: `about ${avalonMoneyText(converted)}`,
    basis: `At ${avalonRateLine(rate, rates.home)}.`,
    money: converted,
  };
}

export interface AvalonRateDraft {
  readonly currency: string;
  readonly rate: string;
  readonly asOf: string;
}

/**
 * What a foreign invoice actually brought in, from the bank row that settled it: the rupees, the
 * rate they imply, and how far they are from the estimate at the owner's rate.
 */
export interface AvalonSettledView {
  readonly received: string;
  readonly implied: string;
  readonly difference: string | null;
  readonly impliedRate: AvalonRateDraft;
}

export function avalonSettled(
  invoice: AvalonMoney,
  bank: AvalonMoney,
  bankDay: string,
  rates: AvalonRates | null,
  storedRate?: string,
): AvalonSettledView | null {
  if (invoice.currency === bank.currency || invoice.minor === 0) return null;
  const exact = storedRate ?? avalonImpliedRate(invoice, bank);
  const rate = exact.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const impliedRate = { currency: invoice.currency, rate, asOf: bankDay };
  const estimate = rates === null ? null : avalonEstimate(invoice, rates);
  const gap =
    estimate === null || estimate.money.currency !== bank.currency
      ? null
      : bank.minor - estimate.money.minor;
  return {
    received: avalonMoneyText(bank),
    // Said as the invoice's payment row and the card say it: "a rate of 83.50".
    implied: `a rate of ${avalonRateShown(exact)}`,
    difference:
      gap === null || estimate === null
        ? null
        : gap === 0
          ? `The same as the estimate at your rate.`
          : `${avalonMoneyText({ minor: Math.abs(gap), currency: bank.currency })} ${gap > 0 ? "more" : "less"} than the estimate at your rate (${estimate.text.replace(/^about /, "")}).`,
    impliedRate,
  };
}

/** "US Dollar (USD)", or the code alone where this device can't name it. */
export function avalonCurrencyName(currency: string): string {
  try {
    const name = new Intl.DisplayNames(undefined, { type: "currency" }).of(currency);
    return name === undefined || name === currency ? currency : `${name} (${currency})`;
  } catch {
    return currency;
  }
}
