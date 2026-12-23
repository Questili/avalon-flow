import {
  AVALON_MOST_HOLIDAYS,
  type AvalonCompanyProfile,
  type AvalonCompanyProfileSetInput,
  type AvalonHoliday,
  type AvalonOrgId,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";

import { avalonBillSenderToday } from "./avalonBillSenders.ts";
import { AVALON_WEEKDAYS } from "./avalonCheckIns.ts";
import { avalonRateDay } from "./avalonCurrency.ts";

/** Which days the company works: its days off each week and its holidays, in Company details. */
export const AVALON_WORKDAYS = {
  title: msg("Working days"),
  detail: msg(
    "Spaces leave these days out when they count working days, as for time off or a reply due in two days.",
  ),
  off: msg("Days off each week"),
  noneOff: msg("None"),
  holidays: msg("Holidays"),
  noHolidays: msg("None listed"),
  edit: msg("Edit working days"),
  save: msg("Save working days"),
  example: msg("2026-12-25 Christmas"),
  holidaysHelp: msg("One on each line: the day, then its name. You can paste a list from a sheet."),
  past: msg("After the last holiday listed, only the days off each week are left out."),
  later: msg("Days already saved on a record stay as they are. What a Space works out changes."),
  noDayLeft: msg("Leave at least one day to work."),
};

export interface AvalonWorkdaysDraft {
  readonly daysOff: ReadonlyArray<number>;
  /** One holiday a line, as typed or pasted. */
  readonly holidays: string;
}
export const avalonWorkdaysDraftOf = (profile: AvalonCompanyProfile): AvalonWorkdaysDraft => ({
  daysOff: [...(profile.daysOff ?? [0, 6])].sort((a, b) => a - b),
  holidays: (profile.holidays ?? []).map(({ day, name }) => `${day} ${name}`).join("\n"),
});

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const dayText = (year: number, month: number, day: number): string | null => {
  // oxlint-disable-next-line effecttsgo/global-date -- A pasted day is checked in a form, outside an Effect runtime.
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day
    ? at.toISOString().slice(0, 10)
    : null;
};
const ISO = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/;
const DAY_FIRST = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4})\b/i;
const MONTH_FIRST = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i;
const NUMBERS = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/;

type Found = { readonly text: string; readonly days: ReadonlyArray<string> };
/** The day a line names; two when its numbers could be read either way round. */
const dayIn = (line: string): Found | null => {
  const found = (text: string, ...days: ReadonlyArray<string | null>): Found | null => {
    const real = [...new Set(days.flatMap((day) => day ?? []))];
    return real.length === 0 ? null : { text, days: real };
  };
  const iso = ISO.exec(line);
  if (iso) return found(iso[0], dayText(Number(iso[1]), Number(iso[2]), Number(iso[3])));
  const named = DAY_FIRST.exec(line);
  if (named && monthOf(named[2]!) > 0)
    return found(named[0], dayText(Number(named[3]), monthOf(named[2]!), Number(named[1])));
  const american = MONTH_FIRST.exec(line);
  if (american && monthOf(american[1]!) > 0)
    return found(
      american[0],
      dayText(Number(american[3]), monthOf(american[1]!), Number(american[2])),
    );
  const numbers = NUMBERS.exec(line);
  if (!numbers) return null;
  const [one, two, year] = [Number(numbers[1]), Number(numbers[2]), Number(numbers[3])];
  return found(numbers[0], dayText(year, two, one), dayText(year, one, two));
};
/** What a sheet puts beside the name: the day of the week, or the row's number. */
const isBeside = (text: string) =>
  /^(?:mon|tue|wed|thu|fri|sat|sun)(?:s|nes|rs|ur)?(?:day)?$/i.test(text) ||
  /^\d+[.)]?$/.test(text);

/** The holidays in typed or pasted lines, in order, or what is wrong with the first that can't be read. */
export function avalonHolidaysRead(
  text: string,
  m: M,
):
  | { readonly ok: true; readonly holidays: ReadonlyArray<AvalonHoliday> }
  | { readonly ok: false; readonly problem: string } {
  const problem = (said: string) => ({ ok: false, problem: said }) as const;
  const holidays = new Map<string, AvalonHoliday>();
  for (const [at, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.replaceAll('"', "").trim();
    if (line === "") continue;
    const number = at + 1;
    const found = dayIn(line);
    const day = found?.days[0];
    if (found === null || day === undefined)
      return problem(
        m(msg`Line ${{ number }}: write the day with its year, such as 2026-12-25 Christmas.`),
      );
    if (found.days.length > 1)
      return problem(
        m(
          msg`Line ${{ number }}: ${{ written: found.text }} could be two days. Write ${{ first: found.days[0]! }} or ${{ second: found.days[1]! }}.`,
        ),
      );
    const name = line
      .replace(found.text, "\t")
      .split(/[\t,;|()]|\s[-–—]\s/)
      .map((part) => part.replace(/^[\s:–—-]+|[\s:–—-]+$/g, ""))
      .filter((part) => part !== "" && !isBeside(part))
      .join(", ");
    if (name === "")
      return problem(m(msg`Line ${{ number }}: add the holiday's name after the day.`));
    if (name.length > 80)
      return problem(m(msg`Line ${{ number }}: that name is too long. Keep it to 80 letters.`));
    if (holidays.has(day))
      return problem(m(msg`Line ${{ number }}: ${{ day }} is already listed.`));
    holidays.set(day, { day, name });
  }
  if (holidays.size > AVALON_MOST_HOLIDAYS)
    return problem(
      m(
        msg`That is more than ${{ most: AVALON_MOST_HOLIDAYS }} holidays. Keep this year's and the next.`,
      ),
    );
  return {
    ok: true,
    holidays: [...holidays.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** The edit as the host takes it: only what changed, and `null` when nothing did. */
export function avalonWorkdaysInput(
  orgId: AvalonOrgId,
  profile: AvalonCompanyProfile,
  draft: AvalonWorkdaysDraft,
  m: M,
):
  | { readonly ok: true; readonly input: AvalonCompanyProfileSetInput | null }
  | { readonly ok: false; readonly problem: string } {
  if (draft.daysOff.length === AVALON_WEEKDAYS.length)
    return { ok: false, problem: m(AVALON_WORKDAYS.noDayLeft) };
  const read = avalonHolidaysRead(draft.holidays, m);
  if (!read.ok) return read;
  const change = {
    ...(same(draft.daysOff, avalonWorkdaysDraftOf(profile).daysOff)
      ? {}
      : { daysOff: draft.daysOff }),
    ...(same(read.holidays, profile.holidays ?? []) ? {} : { holidays: read.holidays }),
  };
  return {
    ok: true,
    input: Object.keys(change).length === 0 ? null : { orgId, rev: profile.rev, ...change },
  };
}

/** The two lines to read: "Saturday, Sunday", and how far the holidays go. */
export function avalonWorkdaysRead(profile: AvalonCompanyProfile, now: Date, m: M) {
  const today = avalonBillSenderToday(now);
  const off = AVALON_WEEKDAYS.filter(({ day }) => (profile.daysOff ?? [0, 6]).includes(day));
  const holidays = profile.holidays ?? [];
  const last = holidays.at(-1);
  const next = holidays.find(({ day }) => day >= today);
  const listed = (count: number, day: string) =>
    count === 1
      ? m(msg`1 listed, on ${{ day }}.`)
      : m(msg`${{ count }} listed, the last on ${{ day }}.`);
  return {
    off: off.length === 0 ? m(AVALON_WORKDAYS.noneOff) : off.map(({ long }) => long).join(", "),
    holidays:
      last === undefined
        ? m(AVALON_WORKDAYS.noHolidays)
        : [
            listed(holidays.length, avalonRateDay(last.day)),
            ...(next === undefined
              ? []
              : [m(msg`Next: ${{ name: next.name }}, ${{ day: avalonRateDay(next.day) }}.`)]),
          ].join(" "),
  };
}
