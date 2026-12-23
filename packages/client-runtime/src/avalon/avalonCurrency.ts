// oxlint-disable effecttsgo/global-date -- Pure view helpers format a rate's day for React render, outside an Effect runtime.
import {
  avalonCurrency,
  avalonImpliedRate,
  avalonRateShown,
  avalonWhenFormat,
} from "@t3tools/contracts";
import type {
  AvalonRecordDetail,
  AvalonRecordKey,
  AvalonCompanyProfile,
  AvalonCompanyProfileSetInput,
  AvalonCurrencyRate,
  AvalonMoney,
  AvalonMoneyAbout,
  AvalonMoneySummary,
  AvalonMoneyTotals,
  AvalonOrgId,
} from "@t3tools/contracts";

import { avalonMinorDigits, avalonMoneyText } from "./avalonLists.ts";

/**
 * Money in more than one currency. Every exact figure stays in its own currency; beside a foreign
 * one goes "about ₹x" at a rate the owner set or a bank row showed. An estimate is never added
 * into an exact figure, an invoice, a receipt or an export.
 */

/** "rupees" for INR, a currency's code where it has no name of its own. */
const homeUnits = (home: string) => {
  const major = avalonCurrency(home).major;
  return major === home ? home : major.toLowerCase();
};

export const AVALON_CURRENCY = {
  ratesFailed: "Couldn't load the rates",
  exactStays: "Exact figures, invoices and exports stay in their own currency.",
  paidUnlinked: (currency: string, home: string) =>
    `Paid in ${currency}. No bank row is linked yet, so the ${homeUnits(home)} received aren't known.`,
  noRates: "No rates yet, so no foreign amount shows an estimate.",
  rateForEstimates: "Use this rate for estimates",
  setRate: "Set a rate",
  reference: "Reference rates",
  referenceDetail: "A rate you set below wins for its currency.",
  ownRates: "Your own rates",
  referenceAll: "Every reference rate",
  noOwnRates: "None. Avalon Flow uses the reference rates.",
  setOwn: "Set your own rate",
  rates: "Exchange rates",
  ratesDetail:
    "Used only for the “about” figures beside foreign amounts. Invoices, receipts and exports always keep their own currency.",
  rate: "Rate",
  asOf: "As of",
  save: "Save rate",
  remove: "Remove rate",
  homeCurrency: "Home currency",
  estimate: "Estimate",
  noRate: (currency: string) => `No ${currency} rate set, so no estimate.`,
  badRate: "Enter a rate above zero, like 84.25.",
  badDay: "Enter a day as YYYY-MM-DD.",
  sameAsHome: (currency: string) => `${currency} is the home currency already.`,
  /** "About $1,540 owed at your rates; AED not included". */
  aboutOwed: (amount: string, missing: ReadonlyArray<string>) =>
    `About ${amount} owed at your rates${missing.length === 0 ? "" : `; ${avalonAnd(missing)} not included`}`,
};

const avalonAnd = (parts: ReadonlyArray<string>) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** The rates the owner set and the currency estimates are in. Absent until the profile loads. */
export interface AvalonRates {
  readonly home: string;
  readonly rates: ReadonlyArray<AvalonCurrencyRate>;
  /** The host's newest reference rates: only `avalonRowEstimate` reads them, never a total. */
  readonly reference?: ReadonlyArray<AvalonCurrencyRate>;
}

export const avalonRatesOf = (
  profile: Pick<AvalonCompanyProfile, "homeCurrency" | "rates" | "referenceRates">,
): AvalonRates => ({
  home: profile.homeCurrency,
  rates: profile.rates,
  reference: (profile.referenceRates ?? []).map((one) => ({
    currency: one.currency,
    rate: one.rate,
    asOf: one.day,
  })),
});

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

/**
 * "about ₹x" beside one row's foreign amount: a rate a person set, else the host's reference rate,
 * as the host's own figures fall back. Never added into anything or called the owner's rate.
 */
export function avalonRowEstimate(
  money: AvalonMoney,
  rates: AvalonRates | null,
): AvalonEstimate | null {
  if (rates === null) return null;
  return (
    avalonEstimate(money, rates) ??
    avalonEstimate(money, { home: rates.home, rates: rates.reference ?? [] })
  );
}

export interface AvalonTotalsEstimate {
  /** "about ₹14,60,000 in all": every currency counted, so the line is only there when it can be. */
  readonly all: string | null;
  /** Foreign currencies with no rate, which "Set a rate" offers. */
  readonly missing: ReadonlyArray<string>;
  readonly basis: ReadonlyArray<string>;
}

/** One combined estimate for totals in more than one currency; never an exact figure. */
export function avalonTotalsEstimate(
  totals: AvalonMoneyTotals,
  rates: AvalonRates | null,
): AvalonTotalsEstimate | null {
  if (rates === null) return null;
  const foreign = totals.filter((money) => money.currency !== rates.home);
  if (foreign.length === 0) return null;
  const missing = foreign.filter((money) => avalonRateFor(rates, money.currency) === null);
  const basis = foreign.flatMap((money) => {
    const rate = avalonRateFor(rates, money.currency);
    return rate === null ? [] : [avalonRateLine(rate, rates.home)];
  });
  if (missing.length > 0)
    return { all: null, missing: missing.map((money) => money.currency), basis };
  let sum = 0n;
  for (const money of totals) {
    const exact =
      money.currency === rates.home
        ? BigInt(money.minor) * EXACT
        : exactAt(money, avalonRateFor(rates, money.currency)?.rate ?? "", rates.home);
    if (exact === null) return { all: null, missing: [], basis };
    sum += exact;
  }
  const all = rounded(sum, rates.home, true);
  return {
    all: all === null ? null : `about ${avalonMoneyText(all)} in all`,
    missing: [],
    basis,
  };
}

/**
 * The one line beside what is owed: the host's estimate at the owner's rates, naming what it
 * leaves out. An older host sends none; then it is this client's, only with every rate set.
 */
export function avalonOwedAbout(
  summary: {
    readonly owed: Pick<AvalonMoneySummary["owed"], "total">;
    readonly about?: AvalonMoneySummary["about"];
  },
  rates: AvalonRates | null,
): { readonly text: string; readonly basis: ReadonlyArray<string> } | null {
  if (summary.about === undefined) {
    const all = avalonTotalsEstimate(summary.owed.total, rates);
    return all?.all == null
      ? null
      : { text: `${all.all} owed (estimate)`, basis: all.basis.map((line) => `At ${line}.`) };
  }
  const about: AvalonMoneyAbout | undefined = summary.about.owed;
  if (about === undefined) return null;
  const basis = summary.owed.total.flatMap((money) => {
    const rate =
      rates === null || money.currency === about.home || about.missing.includes(money.currency)
        ? null
        : avalonRateFor(rates, money.currency);
    return rate === null ? [] : [`At ${avalonRateLine(rate, about.home)}.`];
  });
  return { text: AVALON_CURRENCY.aboutOwed(avalonMoneyText(about.total), about.missing), basis };
}

/** The foreign currencies among `totals` that have no rate yet. */
export const avalonMissingRates = (totals: AvalonMoneyTotals, rates: AvalonRates | null) =>
  rates === null
    ? []
    : [
        ...new Set(
          totals
            .filter(
              (money) =>
                money.currency !== rates.home && avalonRateFor(rates, money.currency) === null,
            )
            .map((money) => money.currency),
        ),
      ];

export interface AvalonRateDraft {
  readonly currency: string;
  readonly rate: string;
  readonly asOf: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The profile change that sets (or, with `remove`, drops) one rate; a problem to show instead. */
export function avalonRateInput(
  orgId: AvalonOrgId,
  profile: Pick<AvalonCompanyProfile, "rev" | "homeCurrency" | "rates">,
  draft: AvalonRateDraft,
  remove = false,
): { readonly input: AvalonCompanyProfileSetInput } | { readonly problem: string } {
  const currency = draft.currency.trim().toUpperCase();
  const others = profile.rates.filter((one) => one.currency !== currency);
  if (remove) return { input: { orgId, rev: profile.rev, rates: others } };
  if (currency === profile.homeCurrency) return { problem: AVALON_CURRENCY.sameAsHome(currency) };
  if (avalonRateMicros(draft.rate) === null) return { problem: AVALON_CURRENCY.badRate };
  if (!DAY.test(draft.asOf.trim())) return { problem: AVALON_CURRENCY.badDay };
  const rate = draft.rate.trim().replace(/,/g, "");
  return {
    input: {
      orgId,
      rev: profile.rev,
      rates: [...others, { currency, rate, asOf: draft.asOf.trim() }].sort((a, b) =>
        a.currency.localeCompare(b.currency),
      ),
    },
  };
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

/**
 * What a foreign invoice actually brought in, summed over its live cross-currency payments that
 * carry a stored received amount; null when none does so the caller can fall back to the bank row.
 * The rate and the difference are of the first currency received, nearly always the only one.
 */
export function avalonSettledPayment(
  item: Pick<AvalonRecordDetail, "amount" | "payments">,
  rates: AvalonRates | null,
): AvalonSettledView | null {
  if (item.amount === undefined) return null;
  const sums = new Map<
    string,
    { paid: AvalonMoney; received: AvalonMoney; day: string; rate: string | undefined }
  >();
  for (const { amount, received, rate, paidOn, voidedAt } of item.payments ?? []) {
    if (voidedAt !== null || received === undefined || rate === undefined) continue;
    const had = sums.get(received.currency);
    sums.set(
      received.currency,
      had === undefined
        ? { paid: amount, received, day: paidOn, rate }
        : {
            paid: { ...amount, minor: had.paid.minor + amount.minor },
            received: { ...received, minor: had.received.minor + received.minor },
            day: paidOn > had.day ? paidOn : had.day,
            rate: undefined,
          },
    );
  }
  const [first, ...others] = sums.values();
  if (first === undefined) return null;
  const settled = avalonSettled(first.paid, first.received, first.day, rates, first.rate);
  return settled === null || others.length === 0
    ? settled
    : {
        ...settled,
        received: avalonAnd([...sums.values()].map((one) => avalonMoneyText(one.received))),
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

/** How a foreign-currency invoice says what currency it is in, and what it is about worth. */
export interface AvalonInvoiceCurrencyView {
  readonly currency: string;
  /** The company's home currency, the one an estimate is in. */
  readonly home: string;
  /** "Amounts in US Dollar (USD)". */
  readonly label: string;
  readonly estimate: AvalonEstimate | null;
  readonly missingRate: boolean;
  /** The bank row that settled it, when a statement or an agent linked one. */
  readonly bank: AvalonRecordKey | null;
}

export function avalonInvoiceCurrency(
  item: Pick<AvalonRecordDetail, "amount" | "links">,
  rates: AvalonRates | null,
): AvalonInvoiceCurrencyView | null {
  const amount = item.amount;
  if (amount === undefined || rates === null || amount.currency === rates.home) return null;
  const bank =
    item.links.find(
      (link) => link.kind === "record" && link.relation === "evidence" && link.record !== undefined,
    )?.record?.key ?? null;
  const estimate = avalonEstimate(amount, rates);
  return {
    currency: amount.currency,
    home: rates.home,
    label: `Amounts in ${avalonCurrencyName(amount.currency)}`,
    estimate,
    missingRate: estimate === null,
    bank: bank as AvalonRecordKey | null,
  };
}
