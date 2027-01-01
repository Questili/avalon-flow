/**
 * Avalon's one way to write a day and a time, in the reader's zone. The locale picks the clock (CLDR:
 * 24-hour en-GB, 12-hour en-US and en-IN). Clients use the device's locale; the server writes a
 * company's people's text in its region's (`textLocale`, server work/companyProfile.ts).
 */

/** The locale of agent-facing text, and of people's text for a company whose region Avalon has no row for. */
export const AVALON_TEXT_LOCALE = "en-GB";

const STYLES = {
  /** "03:05" or "3:05 AM", by the locale's clock. */
  time: {},
  /** "Tue 17 Nov". */
  day: { weekday: "short", day: "numeric", month: "short" },
  /** "Tue 17 Nov 2026". */
  dayYear: { weekday: "short", day: "numeric", month: "short", year: "numeric" },
  /** "17 Nov". */
  date: { day: "numeric", month: "short" },
  /** "17 Nov 2026". */
  dateYear: { day: "numeric", month: "short", year: "numeric" },
  /** "Tuesday". */
  weekday: { weekday: "long" },
  /** "Tue". */
  weekdayShort: { weekday: "short" },
  /** "T". */
  weekdayNarrow: { weekday: "narrow" },
  /** "Tuesday 17 November". */
  longDay: { weekday: "long", day: "numeric", month: "long" },
  /** "Tue 17 Nov, 03:05". */
  dayTime: { weekday: "short", day: "numeric", month: "short", withTime: true },
  /** "17 Nov, 03:05". */
  dateTime: { day: "numeric", month: "short", withTime: true },
  dateTimeYear: { day: "numeric", month: "short", year: "numeric", withTime: true },
  /** "Nov". */
  month: { month: "short" },
  /** "2026". */
  year: { year: "numeric" },
} as const;
export type AvalonWhenStyle = keyof typeof STYLES;

export interface AvalonWhenOptions {
  /** The IANA zone the reader is in; the runtime's own when left out, as on a device. */
  readonly zone?: string | undefined;
  /** Left out on a client: the device's own. */
  readonly locale?: string | undefined;
}

const held = new Map<string, Intl.DateTimeFormat>();
/** The locale's own clock: two-digit 24-hour times where it keeps one, else 12-hour. */
const clockOf = (locale: string | undefined) => {
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h23" || cycle === "h24"
    ? ({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const)
    : ({ hour: "numeric", minute: "2-digit", hourCycle: "h12" } as const);
};

/** The formatter for `style`, kept per zone and locale; `.format` and `.formatToParts` as Intl's. */
export const avalonWhenFormat = (
  style: AvalonWhenStyle,
  options: AvalonWhenOptions = {},
): Intl.DateTimeFormat => {
  const key = `${style}|${options.zone ?? ""}|${options.locale ?? ""}`;
  const found = held.get(key);
  if (found !== undefined) return found;
  const { withTime, ...fields }: { withTime?: boolean } & Intl.DateTimeFormatOptions = {
    ...STYLES[style],
  };
  const made = new Intl.DateTimeFormat(options.locale, {
    ...fields,
    ...(style === "time" || withTime === true ? clockOf(options.locale) : {}),
    ...(options.zone === undefined ? {} : { timeZone: options.zone }),
  });
  held.set(key, made);
  return made;
};

/** An instant written in `style`: `formatAvalonWhen(at, "time", { zone, locale: AVALON_TEXT_LOCALE })`. */
export const formatAvalonWhen = (
  at: number | Date,
  style: AvalonWhenStyle,
  options: AvalonWhenOptions = {},
) => avalonWhenFormat(style, options).format(at);

/** A wall-clock moment's time as its reader writes it: "3:46 PM" for `2026-12-22T15:46`. */
export const avalonTimeName = (moment: string, locale?: string) => {
  const at = Date.parse(`2000-01-01T${moment.slice(11, 16)}Z`);
  return Number.isNaN(at)
    ? moment.slice(11, 16)
    : formatAvalonWhen(at, "time", { zone: "UTC", locale });
};

/** "22 Dec 2026", or "22 Dec 2026 09:30" for `2026-12-22T09:30`: what a record named by its day is called. */
export const avalonDayName = (day: string, locale: string = AVALON_TEXT_LOCALE) => {
  const at = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(at)) return day;
  const name = formatAvalonWhen(at, "dateYear", { zone: "UTC", locale });
  return day.length > 10 ? `${name} ${avalonTimeName(day, locale)}` : name;
};

/** A day's parts in no order: "Dec 22, 2026 3:46 PM" and "22 Dec 2026 15:46" come out the same. */
const dayParts = (text: string) =>
  text
    .toLowerCase()
    .replace(/(\d{1,2}):(\d\d)(?:\s*([ap])\.?m\.?)?/gu, (_, hour, minute, half) => {
      const h = half === undefined ? Number(hour) : (Number(hour) % 12) + (half === "p" ? 12 : 0);
      return `t${h}m${Number(minute)}`;
    })
    .split(/[^\p{L}\p{N}]+/u)
    .filter((part) => part !== "")
    .map((part) =>
      /^\d+$/.test(part) ? String(Number(part)) : /\d/.test(part) ? part : part.slice(0, 3),
    );

/** Whether a text ends with this day as the host named it, in whichever English it wrote it. */
export const avalonEndsWithDay = (text: string, day: string) => {
  const own = dayParts(avalonDayName(day));
  const last = dayParts(text).slice(-own.length);
  return last.sort().join() === own.sort().join();
};

const PARTS = new Map<string, Intl.DateTimeFormat>();
/** An instant's calendar fields in `zone`, as numbers, for working out days and hours. */
export const avalonWhenParts = (at: number | Date, zone: string) => {
  let format = PARTS.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    PARTS.set(zone, format);
  }
  const parts = Object.fromEntries(
    format.formatToParts(at).map((part) => [part.type, part.value]),
  ) as Record<string, string>;
  const number = (type: string) => Number.parseInt(parts[type] ?? "0", 10);
  return {
    year: number("year"),
    month: number("month"),
    day: number("day"),
    hour: number("hour") % 24,
    minute: number("minute"),
    second: number("second"),
    /** "Mon" to "Sun". */
    weekday: parts.weekday ?? "",
    /** `2026-11-17`. */
    isoDay: `${parts.year}-${parts.month}-${parts.day}`,
  };
};

// ICU still answers with a zone's old spelling; people know it by the current one.
export const AVALON_ZONE_NAMES: Readonly<Record<string, string>> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Godthab": "America/Nuuk",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** A zone as profiles name it: "Asia/Kolkata", never the old "Asia/Calcutta". */
export const avalonZoneName = (zone: string) => AVALON_ZONE_NAMES[zone] ?? zone;

const NAMED = new Map<string, Intl.DateTimeFormat>();
const zoneNamer = (
  zone: string,
  style: "longGeneric" | "long" | "short",
  locale: string | undefined,
) => {
  const key = `${style}|${zone}|${locale ?? ""}`;
  const found = NAMED.get(key);
  if (found !== undefined) return found;
  const made = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: style });
  NAMED.set(key, made);
  return made;
};
/**
 * The zone's whole name. An iPhone's engine returns it in pieces and calls only some of them its
 * name ("GMT", "+", "5", ":", "30"), so it is everything from the first piece on, less the ")" or
 * the date that a few languages write after it.
 */
const zoneNameIn = (format: Intl.DateTimeFormat, at: number) => {
  const parts = format.formatToParts(at);
  const from = parts.findIndex((part) => part.type === "timeZoneName");
  if (from === -1) return "";
  const name = parts
    .slice(from)
    .map((part) => part.value)
    .join("");
  return parts[from - 1]?.value.endsWith("(")
    ? name.replace(/\)$/, "")
    : name.replace(/\s+\d+\/\d+\/\d+$/, "");
};
const OFFSET_ONLY = /^(GMT|UTC)([+\-\u2212]|$)/;
// POSIX signs: `Etc/GMT-13` is thirteen hours ahead of UTC.
const FIXED_OFFSET = /^Etc\/GMT([+-])(\d{1,2})$/;

const UNIVERSAL = /^(?:Etc\/)?(?:UTC|UCT|GMT|GMT0|Universal|Zulu|Greenwich)$/;

/**
 * A zone as a person names it, in the platform's words for this language: "India Standard Time",
 * "Pacific Time". Never the id; "Kolkata" where the platform has no name for it.
 */
export function avalonZoneWords(zone: string, at: number, locale?: string): string {
  // People say "UTC"; the platform's long name ("Coordinated Universal Time") reads as jargon.
  if (UNIVERSAL.test(zone)) return "UTC";
  for (const style of ["longGeneric", "long"] as const) {
    try {
      const name = zoneNameIn(zoneNamer(zone, style, locale), at);
      if (name !== "" && !OFFSET_ONLY.test(name)) return name;
    } catch {
      // An engine without this style, or a zone it doesn't know: try the next.
    }
  }
  const fixed = FIXED_OFFSET.exec(zone);
  if (fixed !== null) return `GMT${fixed[1] === "-" ? "+" : "-"}${Number(fixed[2])}`;
  return (avalonZoneName(zone).split("/").at(-1) ?? zone).replaceAll("_", " ");
}

/** A zone's short name then, to stand beside a time: "EST", "GMT+5:30". */
export const avalonZoneShort = (zone: string, at: number, locale?: string): string =>
  UNIVERSAL.test(zone)
    ? "UTC"
    : // An iPhone writes London's winter as "GMT+0".
      zoneNameIn(zoneNamer(zone, "short", locale), at).replace(/^(GMT|UTC)[+\-\u2212]0$/, "$1") ||
      avalonZoneWords(zone, at, locale);

const HOUR_MS = 3_600_000;
const wallOf = (at: number, zone: string) => {
  const { isoDay, hour, minute, second } = avalonWhenParts(at, zone);
  return Date.UTC(
    Number(isoDay.slice(0, 4)),
    Number(isoDay.slice(5, 7)) - 1,
    Number(isoDay.slice(8, 10)),
    hour,
    minute,
    second,
  );
};
/**
 * When a wall-clock moment (`2026-12-22T09:30`) comes in `zone`: the first time where clocks going
 * back bring it twice, the moment clocks jump to it where going forward skips it.
 */
export const avalonInstantOf = (moment: string, zone: string) => {
  const wall = Date.parse(`${moment.slice(0, 16)}Z`);
  // A zone changes its clock at most once in two days, so these are the offsets on either side.
  const before = wallOf(wall - 24 * HOUR_MS, zone) - (wall - 24 * HOUR_MS);
  const after = wallOf(wall + 24 * HOUR_MS, zone) - (wall + 24 * HOUR_MS);
  const early = wall - before;
  if (wallOf(early, zone) === wall) return early;
  const late = wall - after;
  if (wallOf(late, zone) === wall) return late;
  // Skipped: the change lies between the two, at the first instant whose offset is the new one.
  let from = Math.min(early, late);
  let to = Math.max(early, late);
  while (to - from > 60_000) {
    const middle = from + Math.floor((to - from) / 120_000) * 60_000;
    if (wallOf(middle, zone) - middle === after) to = middle;
    else from = middle;
  }
  return to;
};

const daysTo = (from: string, to: string) =>
  Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10));

export interface AvalonDueElsewhere {
  readonly at: number;
  /** The company's zone, by name. */
  readonly zone: string;
  /** The day it falls on where the reader is. */
  readonly day: string;
  /** Whether "today" and "tomorrow" mean the same day on both clocks, and so can be said. */
  readonly sameDay: boolean;
}

/**
 * How a time on the company's clock stands for a reader whose own clock shows another one then, or
 * undefined where the two agree. It is written as the company's, with `zone` named beside it.
 */
export const avalonDueElsewhere = (
  moment: string,
  company: string,
  reader: string,
  now: number,
  locale?: string,
): AvalonDueElsewhere | undefined => {
  if (moment.length <= 10 || company === reader) return undefined;
  const at = avalonInstantOf(moment, company);
  if (Number.isNaN(at) || wallOf(at, reader) === wallOf(at, company)) return undefined;
  const day = avalonWhenParts(at, reader).isoDay;
  return {
    at,
    zone: avalonZoneWords(company, at, locale),
    day,
    sameDay:
      daysTo(avalonWhenParts(now, reader).isoDay, day) ===
      daysTo(avalonWhenParts(now, company).isoDay, moment),
  };
};
