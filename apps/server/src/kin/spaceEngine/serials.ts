// The numbers the app counts out itself, and how one a record already had fits among them.
import type { CKind } from "./lang.ts";
import { alikeText } from "./reader.ts";

const YEAR = "{year}";
const COMPANY_YEAR = "{company_year}";
const COUNT = /\{(0+)\}/;

export const numberFields = (kind: CKind) =>
  Object.values(kind.fields).filter((field) => field.d.type === "serial");
export const patternOf = (d: { readonly pattern?: string }) => d.pattern ?? "{0}";
/** Whether a number written this way says which one it is. */
export const isCounted = (pattern: string) => COUNT.test(pattern);
/** A pattern with the company's year in it counts afresh in each of them. */
export const isYearly = (pattern: string) => pattern.includes(COMPANY_YEAR);
export const countOf = (kind: string, field: string, companyYear: string | undefined) =>
  companyYear === undefined ? `${kind}.${field}` : `${kind}.${field}.${companyYear}`;

export const written = (
  pattern: string,
  n: number,
  { today, companyYear }: { readonly today: string; readonly companyYear: string | undefined },
) =>
  pattern
    .replace(COMPANY_YEAR, companyYear ?? "")
    .replace(YEAR, today.slice(0, 4))
    .replace(COUNT, (_, zeros: string) => String(n).padStart(zeros.length, "0"));

const styles = new Map<string, RegExp>();
/** Reads a number as it is compared, so one the app would write alike counts, however it was typed. */
const styleOf = (pattern: string) => {
  let had = styles.get(pattern);
  if (had === undefined) {
    const marked = pattern
      .replace(COMPANY_YEAR, "\uE000")
      .replace(YEAR, "\uE001")
      .replace(COUNT, "\uE002");
    // The company's year is read both ways it is ever written: the month it starts in may change.
    had = new RegExp(
      `^${RegExp.escape(alikeText(marked))
        .replace("\uE000", "(?<company>\\d{4}|\\d\\d-\\d\\d)")
        .replace("\uE001", "(?<year>\\d{4})")
        .replace("\uE002", "0*(?<n>\\d{1,9})")}$`,
      "u",
    );
    styles.set(pattern, had);
  }
  return had;
};

/** Whether the app itself could have written this one. */
export const isOurs = (pattern: string, text: string) => styleOf(pattern).test(alikeText(text));
/** The count a number belongs to and how far it is, or nothing where the app will never write it. */
const placeOf = (kind: string, field: string, pattern: string, text: string, today: string) => {
  const { company, year, n } = styleOf(pattern).exec(alikeText(text))?.groups ?? {};
  if (n === undefined || (year !== undefined && year < today.slice(0, 4))) return undefined;
  return { count: countOf(kind, field, company), n: Number(n) };
};
/** The counts, moved past these numbers where they are behind. */
export const countedPast = (
  counts: Readonly<Record<string, number>>,
  numbers: Iterable<{
    readonly kind: string;
    readonly field: string;
    readonly pattern: string;
    readonly text: string;
  }>,
  today: string,
): Record<string, number> => {
  const out = { ...counts };
  for (const { kind, field, pattern, text } of numbers) {
    const at = placeOf(kind, field, pattern, text, today);
    if (at !== undefined && at.n > (out[at.count] ?? 0)) out[at.count] = at.n;
  }
  return out;
};

/** Ends the `via` of an add whose record came with its number, so history can tell it from the app's own. */
export const WITH_NUMBER = ":numbered";

const LONGEST = 40;
const SIGNS = /^[\p{L}\p{M}\p{N} /\\\-\u2010-\u2014_.,:#&()]+$/u;
/** A number a record already had, as it is kept. */
export const readNumber = (
  pattern: string,
  text: string,
): { readonly value: string } | { readonly say: string } => {
  const value = text.replace(/[\p{Zs}\t]+/gu, " ").trim();
  if (isOurs(pattern, value) && !/\p{Cc}/u.test(value)) return { value };
  if (value.length > LONGEST)
    return { say: `This is too long. A number has up to ${LONGEST} characters.` };
  return SIGNS.test(value) && /\p{Nd}/u.test(value)
    ? { value }
    : { say: "This doesn't look like a number." };
};
