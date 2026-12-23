// The numbers the app counts out itself, and how one a record already had fits among them.
import type { CKind } from "./lang.ts";
import { alikeText } from "./reader.ts";

const YEAR = "{year}";
const COMPANY_YEAR = "{company_year}";
const COUNT = /\{(0+)\}/;
/** How many digits of a count are read from a number that came in. */
const MOST_DIGITS = 9;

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

/** The company's year is read both ways it is ever written: the month it starts in may change. */
const READS = [
  { is: COMPANY_YEAR, reads: "(?<company>\\d{4}|\\d\\d-\\d\\d)" },
  { is: YEAR, reads: "(?<year>\\d{4})" },
  { is: COUNT, reads: `0*(?<n>\\d{1,${MOST_DIGITS}})` },
];
/** A piece of a pattern as it is compared. Beside a year or a count a space stays, as it does in a number. */
const plainly = (text: string) => RegExp.escape(alikeText(`.${text}.`).slice(1, -1));
/** Each part is written once, at its first place, so anywhere else it is read as it stands. */
const readsAs = (pattern: string) => {
  const parts = READS.flatMap(({ is, reads }) => {
    const at = typeof is === "string" ? pattern.indexOf(is) : pattern.search(is);
    return at < 0 ? [] : [{ at, end: pattern.indexOf("}", at) + 1, reads }];
  }).toSorted((a, b) => a.at - b.at);
  const told = parts.map(
    ({ at, reads }, i) => plainly(pattern.slice(parts[i - 1]?.end ?? 0, at)) + reads,
  );
  return told.join("") + plainly(pattern.slice(parts.at(-1)?.end ?? 0));
};
const MOST_STYLES = 100;
const styles = new Map<string, RegExp>();
/** Reads a number as it is compared, so one the app would write alike counts, however it was typed. */
const styleOf = (pattern: string) => {
  let had = styles.get(pattern);
  if (had === undefined) {
    had = new RegExp(`^${readsAs(pattern.trim())}$`, "u");
    if (styles.size >= MOST_STYLES) styles.clear();
    styles.set(pattern, had);
  }
  return had;
};

/** A number written one way as it reads in another, where all the other says is known from it. */
export const rewritten = (from: string, to: string, text: string): string | undefined => {
  const { company, year, n } = styleOf(from).exec(alikeText(text))?.groups ?? {};
  if (
    n === undefined ||
    (company === undefined && to.includes(COMPANY_YEAR)) ||
    (year === undefined && to.includes(YEAR))
  )
    return undefined;
  return to
    .replace(COMPANY_YEAR, company ?? "")
    .replace(YEAR, year ?? "")
    .replace(COUNT, (_, zeros: string) => String(Number(n)).padStart(zeros.length, "0"));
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

/** The app's own are longer only where their pattern is. */
const LONGEST = 40;
const SIGNS = /^[\p{L}\p{M}\p{N} /\\\-\u2010-\u2014_.,:#&()]+$/u;
/** A number a record already had, as it is kept. */
export const readNumber = (
  pattern: string,
  text: string,
): { readonly value: string } | { readonly say: string } => {
  const value = text.replace(/[\p{Zs}\t]+/gu, " ").trim();
  const most = Math.max(LONGEST, pattern.length + MOST_DIGITS);
  if (value.length > most)
    return { say: `This is too long. A number has up to ${most} characters.` };
  if (isOurs(pattern, value) && !/\p{Cc}/u.test(value)) return { value };
  return SIGNS.test(value) && /\p{Nd}/u.test(value)
    ? { value }
    : { say: "This doesn't look like a number." };
};
