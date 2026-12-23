import * as DateTime from "effect/DateTime";

import type { T } from "./lang.ts";
import type { Weekday } from "./workdays.ts";

/**
 * Company-level details that formulas (`company.<detail>`) and `{company_year}` serial patterns read.
 * Supplied by the host service (from the company profile) or by an example / test.
 */
export type CompanyDetails = {
  readonly country?: string | null | undefined;
  readonly state?: string | null | undefined;
  readonly tax_registered?: "yes" | "no" | undefined;
  readonly tax_rate?: number | null | undefined;
  /** Whether its prices have that tax in them already. */
  readonly prices_include_tax?: "yes" | "no" | undefined;
  /** First month of the company's financial year (1..12). Defaults to 1 (January). */
  readonly year_start_month?: number | undefined;
  readonly year_start?: string | null | undefined;
  readonly year_end?: string | null | undefined;
  readonly three_months_ago?: string | null | undefined;
  readonly last_month_end?: string | null | undefined;
  readonly home_currency?: string | undefined;
  readonly name?: string | null | undefined;
  /** Its own number for the tax it charges. */
  readonly tax_number?: string | null | undefined;
  /** What that number is called where it is, such as "VAT number". */
  readonly tax_id_name?: string | null | undefined;
  /** The tax it charges, such as "VAT". */
  readonly tax_name?: string | null | undefined;
  /** What its own state's half of a tax is called, where a sale within a state is taxed in two halves. */
  readonly state_tax_name?: string | null | undefined;
  /** The code most of what it sells goes under. */
  readonly tax_code?: string | null | undefined;
  /** What lets it sell abroad without tax: its number and day. */
  readonly export_undertaking?: string | null | undefined;
  /** What `workdays` and `add_workdays` leave out. Saturday and Sunday until it says otherwise. */
  readonly days_off?: ReadonlyArray<Weekday> | undefined;
  readonly holidays?: ReadonlyArray<string> | undefined;
  /** When it opens and shuts on the days it works, for `workhours` and `add_workhours`: ["09:00", "18:00"]. */
  readonly hours?: readonly [string, string] | undefined;
};

export type CompanyDetailName =
  | "country"
  | "state"
  | "tax_registered"
  | "tax_rate"
  | "prices_include_tax"
  | "year_start"
  | "year_end"
  | "three_months_ago"
  | "last_month_end"
  | "home_currency"
  | "name"
  | "tax_number"
  | "tax_id_name"
  | "tax_name"
  | "state_tax_name"
  | "tax_code"
  | "export_undertaking";

export const COMPANY_DETAIL_TYPES: Readonly<Record<CompanyDetailName, T>> = {
  country: { t: "text" },
  state: { t: "text" },
  tax_registered: { t: "choice", of: ["yes", "no"] },
  tax_rate: { t: "num", unit: "%", places: 2 },
  prices_include_tax: { t: "choice", of: ["yes", "no"] },
  year_start: { t: "date", time: false },
  year_end: { t: "date", time: false },
  three_months_ago: { t: "date", time: false },
  last_month_end: { t: "date", time: false },
  home_currency: { t: "text" },
  name: { t: "text" },
  tax_number: { t: "text" },
  tax_id_name: { t: "text" },
  tax_name: { t: "text" },
  state_tax_name: { t: "text" },
  tax_code: { t: "text" },
  export_undertaking: { t: "text" },
};

/** Company details whose value moves with `today`, so a rule may not read them. */
export const DATED_COMPANY_DETAILS: ReadonlySet<CompanyDetailName> = new Set([
  "year_start",
  "year_end",
  "three_months_ago",
  "last_month_end",
]);

const pad2 = (n: number) => String(n).padStart(2, "0");

const startMonthOf = (details: CompanyDetails | undefined): number => {
  if (details?.year_start_month && details.year_start_month >= 1 && details.year_start_month <= 12)
    return details.year_start_month;
  if (details?.year_start && /^\d{4}-\d\d-\d\d$/.test(details.year_start)) {
    const m = Number.parseInt(details.year_start.slice(5, 7), 10);
    if (m >= 1 && m <= 12) return m;
  }
  return 1;
};

const yearStartYear = (today: string, startMonth: number): number => {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const month = Number.parseInt(today.slice(5, 7), 10);
  return month >= startMonth ? year : year - 1;
};

/** `26-27` for any day in an April-starting financial year; `2026` when the year starts in January. */
export const companyYearOf = (today: string, details: CompanyDetails | undefined): string => {
  const startMonth = startMonthOf(details);
  const start = yearStartYear(today, startMonth);
  if (startMonth === 1) return String(start);
  return `${pad2(start % 100)}-${pad2((start + 1) % 100)}`;
};

const shiftMonthStart = (today: string, deltaMonths: number): string => {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const month = Number.parseInt(today.slice(5, 7), 10);
  const idx = year * 12 + (month - 1) + deltaMonths;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${String(y).padStart(4, "0")}-${pad2(m)}-01`;
};

const lastDayOfPreviousMonth = (today: string): string => {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const month = Number.parseInt(today.slice(5, 7), 10);
  const prev = DateTime.subtract(DateTime.makeUnsafe({ year, month, day: 1 }), { days: 1 });
  return DateTime.formatIsoDateUtc(prev);
};

export const companyDetailValue = (
  details: CompanyDetails | undefined,
  today: string,
  home: string,
  name: CompanyDetailName,
): string | number | null => {
  const startMonth = startMonthOf(details);
  switch (name) {
    case "country":
      return details?.country ?? null;
    case "state":
      return details?.state ?? null;
    case "tax_registered":
      return details?.tax_registered ?? "yes";
    case "tax_rate":
      return details?.tax_rate ?? null;
    case "prices_include_tax":
      return details?.prices_include_tax ?? "no";
    case "home_currency":
      return details?.home_currency ?? home;
    case "name":
    case "tax_number":
    case "tax_id_name":
    case "tax_name":
    case "state_tax_name":
    case "tax_code":
    case "export_undertaking":
      return details?.[name] ?? null;
    case "year_start":
      return details?.year_start ?? `${yearStartYear(today, startMonth)}-${pad2(startMonth)}-01`;
    case "year_end":
      return (
        details?.year_end ??
        lastDayOfPreviousMonth(`${yearStartYear(today, startMonth) + 1}-${pad2(startMonth)}-01`)
      );
    case "three_months_ago":
      return details?.three_months_ago ?? shiftMonthStart(today, -3);
    case "last_month_end":
      return details?.last_month_end ?? lastDayOfPreviousMonth(today);
  }
};
