import { AVALON_WEEKDAYS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonWhenFormat, avalonWhenParts } from "@t3tools/contracts/avalonWhen";

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;
const DEFAULT_DAYS_OFF = [0, 6] as const;

// 2024-01-01 is a Monday; days 1..7 map Mon(1)..Sat(6), Sun(0) matching AVALON_WEEKDAYS.
const WEEKDAY_ANCHORS = [
  { day: 1, date: new Date(Date.UTC(2024, 0, 1, 12)) },
  { day: 2, date: new Date(Date.UTC(2024, 0, 2, 12)) },
  { day: 3, date: new Date(Date.UTC(2024, 0, 3, 12)) },
  { day: 4, date: new Date(Date.UTC(2024, 0, 4, 12)) },
  { day: 5, date: new Date(Date.UTC(2024, 0, 5, 12)) },
  { day: 6, date: new Date(Date.UTC(2024, 0, 6, 12)) },
  { day: 0, date: new Date(Date.UTC(2024, 0, 7, 12)) },
] as const;

function parseIsoDay(day: string): readonly [number, number, number] | null {
  const match = ISO_DAY.exec(day);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Converts a zone-independent `YYYY-MM-DD` calendar day to a local noon `Date` for native date
 * pickers, avoiding UTC-to-local date shifts and midnight DST gaps.
 */
export function avalonIsoDayToPickerDate(day: string): Date {
  const parts = parseIsoDay(day);
  if (parts === null) return new Date(2000, 0, 1, 12, 0, 0, 0);
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
}

/** Local start of day for `DateTimePicker` `minimumDate` bounds. */
export function avalonIsoDayStartOfDay(day: string): Date | undefined {
  const parts = parseIsoDay(day);
  return parts === null ? undefined : new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
}

/** Local end of day for `DateTimePicker` `maximumDate` bounds so `day` itself stays selectable. */
export function avalonIsoDayEndOfDay(day: string): Date | undefined {
  const parts = parseIsoDay(day);
  return parts === null ? undefined : new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
}

/** Converts a local `Date` reported by a native date picker back to a `YYYY-MM-DD` calendar day. */
export function avalonPickerDateToIsoDay(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function avalonFallbackIsoDay(now: Date, zone: string | null): string {
  try {
    return avalonWhenParts(now, zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone).isoDay;
  } catch {
    return avalonPickerDateToIsoDay(now);
  }
}

export function avalonClampIsoDay(day: string, earliest?: string, latest?: string): string {
  if (earliest !== undefined && day < earliest) return earliest;
  if (latest !== undefined && day > latest) return latest;
  return day;
}

function addIsoDays(day: string, offset: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + offset))
    .toISOString()
    .slice(0, 10);
}

/**
 * Finds the end of the primary weekend stretch (the longest contiguous run of off days, preferring
 * the one ending on Sunday when tied) so split workweeks (e.g. Mon/Wed/Fri) still know which day
 * closes the week.
 */
function weekEndDay(off: ReadonlySet<number>): number {
  let bestEnd = 0;
  let bestLen = 0;
  for (let start = 0; start < 7; start += 1) {
    if (!off.has(start) || off.has((start + 6) % 7)) continue;
    let len = 1;
    while (len < 7 && off.has((start + len) % 7)) len += 1;
    const end = (start + len - 1) % 7;
    if (len > bestLen || (len === bestLen && end === 0)) {
      bestLen = len;
      bestEnd = end;
    }
  }
  return bestEnd;
}

/**
 * Quick leave range shortcuts anchored to `now` on `zone`'s calendar, respecting configured
 * `daysOff` (defaulting to Sat–Sun when unset). "Rest of week" ends at the last working day of
 * the current week (including split workweeks), or the end of the week if no later working day
 * remains.
 */
export function avalonAwayRangeShortcuts(
  now: Date,
  zone: string | null,
  daysOff?: ReadonlyArray<number>,
) {
  const today = avalonFallbackIsoDay(now, zone);
  const off = new Set(daysOff ?? DEFAULT_DAYS_OFF);
  const weekday = new Date(`${today}T12:00:00.000Z`).getUTCDay();

  let restOfWeekOffset = 0;
  if (off.size > 0 && off.size < 7) {
    const endDay = weekEndDay(off);
    const daysToWeekEnd = (endDay - weekday + 7) % 7;
    let lastWorkOffset = -1;
    for (let offset = daysToWeekEnd; offset >= 0; offset -= 1) {
      if (!off.has((weekday + offset) % 7)) {
        lastWorkOffset = offset;
        break;
      }
    }
    restOfWeekOffset = lastWorkOffset > 0 ? lastWorkOffset : daysToWeekEnd;
  } else {
    restOfWeekOffset = weekday === 0 ? 0 : 7 - weekday;
  }

  return {
    today,
    shortcuts: [
      { id: "today", first: today, last: today },
      { id: "restOfWeek", first: today, last: addIsoDays(today, restOfWeekOffset) },
      { id: "oneWeek", first: today, last: addIsoDays(today, 6) },
      { id: "twoWeeks", first: today, last: addIsoDays(today, 13) },
    ] as const,
  };
}

/** Localized Monday–Sunday narrow and long weekday labels via `avalonWhenFormat`. */
export function avalonLocalizedWeekdays(
  locale: string | undefined,
): ReadonlyArray<{ readonly day: number; readonly narrow: string; readonly long: string }> {
  try {
    const narrowFmt = avalonWhenFormat("weekdayNarrow", { zone: "UTC", locale });
    const longFmt = avalonWhenFormat("weekday", { zone: "UTC", locale });
    return WEEKDAY_ANCHORS.map(({ day, date }) => ({
      day,
      narrow: narrowFmt.format(date),
      long: longFmt.format(date),
    }));
  } catch {
    return AVALON_WEEKDAYS.map(({ day, long }) => ({
      day,
      narrow: long.slice(0, 1),
      long,
    }));
  }
}

const sameDays = (days: ReadonlyArray<number>, want: ReadonlyArray<number>) =>
  days.length === want.length && want.every((day) => days.includes(day));

export function avalonToggleWeekday(days: ReadonlyArray<number>, day: number): number[] {
  return days.includes(day)
    ? days.filter((each) => each !== day)
    : [...days, day].sort((a, b) => a - b);
}

export function avalonWeekdaySchedulePreset(
  days: ReadonlyArray<number>,
): "weekdays" | "everyday" | "custom" {
  if (sameDays(days, [1, 2, 3, 4, 5])) return "weekdays";
  if (sameDays(days, EVERY_DAY)) return "everyday";
  return "custom";
}

export function avalonDaysOffPreset(days: ReadonlyArray<number>): "weekends" | "none" | "custom" {
  if (sameDays(days, DEFAULT_DAYS_OFF)) return "weekends";
  if (days.length === 0) return "none";
  return "custom";
}
