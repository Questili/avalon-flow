import {
  avalonOddDay,
  avalonYearOf,
  type AvalonNumberYear,
  type AvalonOddDay,
} from "@t3tools/contracts/avalonOddDay";

import { companyDetailValue, type CompanyDetails } from "../companyDetails.ts";
import type { C, CKind } from "../lang.ts";
import { isYearly, numberFields, patternOf } from "../serials.ts";
import type { Raw, RawRow } from "../types.ts";

/** The step that gives a record its number, and the day that step asks for: when it goes out. */
const goesOut = (kind: CKind) => {
  for (const { d } of Object.values(kind.fields)) {
    const step = d.type === "serial" ? d.at : undefined;
    const day = (step === undefined ? undefined : kind.d.moves?.[step]?.asks)?.find(
      (name) => kind.fields[name]?.ty.t === "date",
    );
    if (step !== undefined && day !== undefined) return { step, day };
  }
  return undefined;
};
const startsToday = (kind: CKind, name: string) => {
  const field = kind.fields[name];
  return field?.ty.t === "date" && field.suggest?.op === "today";
};

/**
 * Whether a date is the day something happened, and not one that is planned: what a form fills in
 * as today on an entry only ever added, or on a bill.
 */
export const isHappened = (kind: CKind, name: string): boolean =>
  startsToday(kind, name) && (kind.d.posted === true || kind.d.takes?.bills?.day === name);

/** The day this step sends a record out on. Until then it is on a draft, which counts for nothing. */
export const goesOutAt = (kind: CKind, step: string): string | undefined => {
  const out = goesOut(kind);
  return out?.step === step && startsToday(kind, out.day) ? out.day : undefined;
};

/** The numbers with a year in them that this step gives a record, besides any it has already. */
const yearlyAt = (
  kind: CKind,
  step: string,
  cells: Readonly<Record<string, Raw>> | undefined,
): ReadonlyArray<string> =>
  numberFields(kind).flatMap(({ name, d }) => {
    const pattern = patternOf(d);
    const hasYear = isYearly(pattern) || pattern.includes("{year}");
    return hasYear && d.at === step && (cells?.[name] ?? null) === null ? [pattern] : [];
  });

/** Whether the step that gives the number can be taken from here. */
export const isBeforeNumber = (kind: CKind, stage: unknown): boolean =>
  typeof stage === "string" &&
  kind.d.moves?.[goesOut(kind)?.step ?? ""]?.from.includes(stage) === true;

/** Back where its number is given, it keeps the one it has: a quote sent, voided and put back. */
export const isNumbered = (kind: CKind, { stage, cells }: Pick<RawRow, "stage" | "cells">) => {
  const step = goesOut(kind)?.step;
  return (
    step !== undefined &&
    isBeforeNumber(kind, stage) &&
    yearlyAt(kind, step, undefined).length > 0 &&
    yearlyAt(kind, step, cells).length === 0
  );
};

/** The year in the number this step gives the record, as `nextNumber` writes it. None when it has one already. */
export const numberYear = (
  kind: CKind,
  step: string,
  today: string,
  details: CompanyDetails | undefined,
  cells: Readonly<Record<string, Raw>> | undefined,
): AvalonNumberYear | undefined => {
  const [pattern] = yearlyAt(kind, step, cells);
  if (pattern === undefined) return undefined;
  // A plain {year} is the calendar's.
  const from = isYearly(pattern) && companyDetailValue(details, today, "", "year_start");
  const starts = typeof from === "string" ? Number(from.slice(5, 7)) : 1;
  return { year: avalonYearOf(today, starts), starts };
};

/** What an entry in a ledger is for, where that went out first: a payment's invoice, and its day. */
export const goesAfter = (c: C, kind: CKind) => {
  if (kind.d.posted !== true) return undefined;
  for (const { name, ty, d } of Object.values(kind.fields)) {
    const to = ty.t === "link" && d.need ? c.kinds[ty.to] : undefined;
    const day = to && goesOut(to)?.day;
    if (to !== undefined && day !== undefined) return { link: name, day, to: to.name };
  }
  return undefined;
};

/** Going out is what makes money owed on it, as on an invoice and not on a quote. */
export const countsOnceOut = (c: C, kind: CKind): boolean =>
  Object.values(c.kinds).some((one) => goesAfter(c, one)?.to === kind.name);

/** The links of an entry that say its money came in earlier, such as a payment's advance. */
export const drawnFrom = (c: C, kind: CKind): ReadonlyArray<string> =>
  Object.values(kind.fields).flatMap(({ name, ty, d }) => {
    const to = ty.t === "link" && !d.need ? c.kinds[ty.to] : undefined;
    return to?.d.posted === true && Object.keys(to.fields).some((day) => isHappened(to, day))
      ? [name]
      : [];
  });

/** The days these cells would save that may be a slip, by field. */
export const oddDaysIn = (
  c: C,
  kindName: string,
  cells: Readonly<Record<string, Raw>>,
  today: string,
  /** What they are for, and the day they send the record out on. */
  {
    first,
    out,
    number,
  }: {
    readonly first?: { readonly row: Pick<RawRow, "cells">; readonly title: string } | undefined;
    readonly out?: string | undefined;
    readonly number?: AvalonNumberYear | undefined;
  },
): ReadonlyArray<AvalonOddDay> => {
  const kind = c.kinds[kindName];
  if (kind === undefined) return [];
  const on = first?.row.cells[goesAfter(c, kind)?.day ?? ""];
  const isDrawn = drawnFrom(c, kind).some((link) => (cells[link] ?? null) !== null);
  const after =
    first && !isDrawn && typeof on === "string" ? { day: on, title: first.title } : undefined;
  return Object.keys(kind.fields).flatMap((field) => {
    const day = cells[field];
    if (typeof day !== "string" || (field !== out && !isHappened(kind, field))) return [];
    const counts = field !== out || countsOnceOut(c, kind);
    return avalonOddDay(day, today, after, counts, field === out ? number : undefined) ?? [];
  });
};
