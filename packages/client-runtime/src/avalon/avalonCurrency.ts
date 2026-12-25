// oxlint-disable effecttsgo/global-date -- Pure view helpers format a rate's day for React render, outside an Effect runtime.
import { AVALON_CURRENCY_CODES, avalonWhenFormat } from "@t3tools/contracts";
import type { AvalonCurrencyRate, AvalonMoney } from "@t3tools/contracts";

import { avalonMinorDigits } from "./avalonLists.ts";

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

const dayFormat = avalonWhenFormat("dateYear", { zone: "UTC" });
/** "Nov 10, 2026" for a rate's `YYYY-MM-DD` day. */
export const avalonRateDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));

let names: Intl.DisplayNames | undefined;
/** "US Dollar", or the code where this device can't name it. */
const bareName = (currency: string) => {
  try {
    names ??= new Intl.DisplayNames(undefined, { type: "currency" });
    return names.of(currency) ?? currency;
  } catch {
    return currency;
  }
};
/** "US Dollar (USD)", or the code alone where this device can't name it. */
export function avalonCurrencyName(currency: string): string {
  const name = bareName(currency);
  return name === currency ? currency : `${name} (${currency})`;
}

export interface AvalonCurrencyChoice {
  readonly code: string;
  readonly name: string;
}
/** Every currency there is, `first` before the rest. */
export const avalonCurrencyChoices = (
  first: ReadonlyArray<string>,
): ReadonlyArray<AvalonCurrencyChoice> =>
  [...new Set([...first, ...AVALON_CURRENCY_CODES])].map((code) => ({
    code,
    name: bareName(code),
  }));
/** The ones whose code or name holds what was typed. */
export const avalonCurrenciesFound = (
  choices: ReadonlyArray<AvalonCurrencyChoice>,
  typed: string,
) => {
  const words = typed.trim().toLocaleLowerCase();
  return choices.filter((one) => `${one.code} ${one.name}`.toLocaleLowerCase().includes(words));
};
