// oxlint-disable effecttsgo/global-date -- Pure view helpers format a rate's day for React render, outside an Effect runtime.
import { AVALON_CURRENCY_CODES, avalonWhenFormat } from "@t3tools/contracts";
import type { AvalonCurrencyRate } from "@t3tools/contracts";

/** The rates the owner set and the currency estimates are in. Absent until the profile loads. */
export interface AvalonRates {
  readonly home: string;
  readonly rates: ReadonlyArray<AvalonCurrencyRate>;
  /** The host's newest reference rates: only `avalonRowEstimate` reads them, never a total. */
  readonly reference?: ReadonlyArray<AvalonCurrencyRate>;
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
