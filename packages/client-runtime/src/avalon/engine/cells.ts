import { avalonCurrency } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineValueType,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import { formatAvalonWhen, avalonDueElsewhere } from "@t3tools/contracts/avalonWhen";
import { mSource } from "gt-i18n";

import { AVALON_DAY_MS, avalonNextWeekStart, type AvalonClosedDays } from "../avalonDays.ts";
import { avalonSpaceAmount, avalonSpaceDay } from "../avalonSpace.ts";
import { avalonLocalDay } from "../avalonWorkClients.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import type {
  AvalonCellLook,
  AvalonCellPart,
  AvalonCellRole,
  AvalonLookContext,
  AvalonLookTone,
} from "./lookTypes.ts";

export const avalonFilePart = (file: AvalonEngineFile): AvalonCellPart => ({
  id: file.id,
  text: file.name,
  file,
});

const resolver = (context: AvalonLookContext) => context.m ?? mSource;
const localeOf = (context: AvalonLookContext) => context.locale ?? "en-GB";

/** Today where the company is, as "2026-12-22". */
export const avalonEngineToday = (context: AvalonLookContext) =>
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  avalonLocalDay(new Date(context.now), context.zone ?? null);

/**
 * The reader's clock moved onto the day an answer is for, so every date on it is read against that
 * day and not against what this device thinks today is.
 */
export function avalonEngineNow(today: string | undefined, now: number, zone?: string): number {
  if (today === undefined) return now;
  const off = (at: number) => avalonDaysFrom(avalonEngineToday({ now: at, zone }), today);
  const moved = now + off(now) * AVALON_DAY_MS;
  // Near midnight an hour gained or lost on the way lands on the day beside it.
  return moved + off(moved) * 3_600_000;
}

/** The days most often picked, each one tap: today, tomorrow and the day the company's next week starts. */
export function avalonDayChoices(
  today: string,
  closed: AvalonClosedDays,
  { m = mSource, locale }: Pick<AvalonLookContext, "m" | "locale">,
): ReadonlyArray<{ readonly label: string; readonly day: string }> {
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + AVALON_DAY_MS)
    .toISOString()
    .slice(0, 10);
  const start = avalonNextWeekStart(today, closed);
  return [
    { label: m(COPY.today), day: today },
    { label: m(COPY.tomorrow), day: tomorrow },
    ...(start === tomorrow
      ? []
      : [
          {
            label: formatAvalonWhen(Date.parse(`${start}T12:00:00Z`), "weekday", {
              zone: "UTC",
              locale,
            }),
            day: start,
          },
        ]),
  ];
}

export const avalonDaysFrom = (from: string, to: string) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / AVALON_DAY_MS);

/** The engine keeps a time as the company's wall clock, so no zone may move it. */
const HAS_ZONE = /(?:Z|[+-]\d\d:?\d\d)$/;
export function avalonEngineTime(value: string, context: AvalonLookContext): string | null {
  if (!value.includes("T")) return null;
  const zoned = HAS_ZONE.test(value);
  const at = Date.parse(zoned ? value : `${value}Z`);
  if (Number.isNaN(at)) return null;
  return formatAvalonWhen(at, "time", {
    zone: zoned ? context.zone : "UTC",
    locale: context.locale,
  });
}

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** How the company's time reads for someone whose own clock shows another then. */
const elsewhereOf = (moment: string, { now, zone, readerZone, locale }: AvalonLookContext) =>
  zone === undefined || HAS_ZONE.test(moment) || !isCalendarDay(moment.slice(0, 10))
    ? undefined
    : avalonDueElsewhere(moment, zone, readerZone ?? deviceZone(), now, locale);
/** The company's zone, to name beside the times of this day for a reader elsewhere. */
export const avalonZoneBeside = (day: string, context: AvalonLookContext) =>
  elsewhereOf(`${day.slice(0, 10)}T12:00`, context)?.zone;

export function avalonEngineDay(
  value: string,
  context: AvalonLookContext,
  /** "Today" would be another day for this reader, so the day itself is said. */
  asDate = false,
): string {
  const m = resolver(context);
  const day = value.slice(0, 10);
  if (!isCalendarDay(day)) return value;
  const away = asDate ? undefined : avalonDaysFrom(avalonEngineToday(context), day);
  if (away === 0) return m(COPY.today);
  if (away === 1) return m(COPY.tomorrow);
  if (away === -1) return m(COPY.yesterday);
  return avalonSpaceDay(day, {
    now: context.now,
    ...(context.zone === undefined ? {} : { zone: context.zone }),
    ...(context.locale === undefined ? {} : { locale: context.locale }),
  });
}

/** "Today, 11:00", "15 Dec"; "15 Dec, 11:00 Eastern Time" for a reader on another clock. */
function avalonEngineWhen(value: string, context: AvalonLookContext): string {
  const time = avalonEngineTime(value, context);
  if (time === null) return avalonEngineDay(value, context);
  const elsewhere = elsewhereOf(value, context);
  const day = avalonEngineDay(value, context, elsewhere?.sameDay === false);
  const said = elsewhere === undefined ? time : `${time} ${elsewhere.zone}`;
  return resolver(context)(COPY.dayAt(day, said));
}

/** When something happened, on the reader's own clock: "Just now", "5 minutes ago", "Yesterday, 4:10 pm". */
export function avalonEngineMoment(at: number, company: AvalonLookContext): string {
  const context = { ...company, zone: company.readerZone ?? deviceZone() };
  const m = resolver(context);
  const minutes = Math.floor((context.now - at) / 60_000);
  // A change made since the page's clock last moved is ahead of it.
  if (minutes < 1) return m(COPY.justNow);
  if (minutes < 60) return m(COPY.minutesAgo(minutes));
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  const day = avalonEngineDay(avalonLocalDay(new Date(at), context.zone), context);
  return m(
    COPY.dayAt(day, formatAvalonWhen(at, "time", { zone: context.zone, locale: context.locale })),
  );
}

/** "days" as one of them. A unit is written in the plural; one that is an abbreviation stays as it is. */
const singular = (unit: string) =>
  /^\p{L}{2,}[^su\P{L}]s$/u.test(unit) ? unit.replace(/(?<=x|ch|sh|ss)es$|s$/, "") : unit;

function numberText(
  value: number,
  type: Extract<AvalonEngineValueType, { readonly _tag: "number" }>,
  context: AvalonLookContext,
) {
  const text =
    type.places === undefined
      ? avalonSpaceAmount(value, null, localeOf(context))
      : new Intl.NumberFormat(localeOf(context), {
          maximumFractionDigits: type.places,
        }).format(value);
  if (type.unit === undefined) return text;
  if (type.unit === "%") return `${text}%`;
  return `${text} ${value === 1 ? singular(type.unit) : type.unit}`;
}

/** Each currency as its own text; amounts in two currencies are never added up. */
export const avalonAmountTexts = (cell: AvalonEngineCell, context: AvalonLookContext) =>
  cell !== null && typeof cell === "object" && cell._tag === "money"
    ? cell.amounts.map((one) =>
        avalonSpaceAmount(
          one.minor,
          one.currency,
          localeOf(context),
          context.cents?.has(one.currency) ? "always" : "some",
        ),
      )
    : [];

/**
 * The context to draw amounts that stand together: when one amount of a currency has cents, all of
 * that currency show them, so $24,178.00 lines up with $5,309.95.
 */
export function avalonEvenMoney(
  context: AvalonLookContext,
  cells: Iterable<AvalonEngineCell | undefined>,
): AvalonLookContext {
  const cents = new Set(context.cents);
  for (const cell of cells)
    if (cell !== null && typeof cell === "object" && cell._tag === "money")
      for (const { minor, currency } of cell.amounts)
        if (minor % 10 ** avalonCurrency(currency).decimals !== 0) cents.add(currency);
  return cents.size === 0 ? context : { ...context, cents };
}

function partsOf(
  cell: AvalonEngineCell,
  context: AvalonLookContext,
): ReadonlyArray<AvalonCellPart> {
  if (cell === null || typeof cell !== "object") return [];
  if (cell._tag === "people") return cell.who.map((one) => ({ id: one.id, text: one.name }));
  if (cell._tag === "files") return cell.files.map(avalonFilePart);
  if (cell._tag === "links") {
    const m = resolver(context);
    return cell.to.map((one) => ({
      id: one.id,
      text: one.title.trim() || m(one.id === null ? COPY.hiddenRecord : COPY.untitled),
    }));
  }
  return [];
}

/** A value as the reader reads it, or null when it is blank. */
export function avalonCellText(
  type: AvalonEngineValueType,
  cell: AvalonEngineCell | undefined,
  context: AvalonLookContext,
): string | null {
  if (cell === null || cell === undefined || cell === "") return null;
  if (typeof cell === "boolean") return resolver(context)(cell ? COPY.yes : COPY.no);
  if (typeof cell === "number")
    return numberText(cell, type._tag === "number" ? type : { _tag: "number" }, context);
  if (typeof cell === "string") {
    if (type._tag === "date") return avalonEngineWhen(cell, context);
    if (type._tag === "choice") return type.of.find((one) => one.id === cell)?.label ?? cell;
    return cell;
  }
  const texts =
    cell._tag === "money"
      ? avalonAmountTexts(cell, context)
      : cell._tag === "texts"
        ? cell.texts
        : partsOf(cell, context).map((one) => one.text);
  if (texts.length === 0) return null;
  return texts.join(cell._tag === "money" ? " + " : ", ");
}

function avalonCellRole(type: AvalonEngineValueType): AvalonCellRole {
  switch (type._tag) {
    case "money":
      return "amount";
    case "date":
      return type.time ? "time" : "date";
    case "text":
      if (type.long) return "longText";
      switch (type.as) {
        case "phone":
        case "email":
        case "address":
        case "web":
          return type.as;
        default:
          return "text";
      }
    default:
      return type._tag;
  }
}

/** Each phone number, address and website a cell holds, with what a tap on it opens. */
export function avalonCellReach(
  role: AvalonCellRole,
  cell: AvalonEngineCell | undefined,
  mapUrl: (query: string) => string,
): ReadonlyArray<{ readonly text: string; readonly url: string }> {
  const urlOf: Partial<Record<AvalonCellRole, (text: string) => string>> = {
    phone: (text) => `tel:${text.replaceAll(/[^\d+]/g, "")}`,
    email: (text) => `mailto:${text}`,
    address: (text) => mapUrl(encodeURIComponent(text)),
    web: (text) => (/^https?:\/\//i.test(text) ? text : `https://${text}`),
  };
  const open = urlOf[role];
  const texts =
    typeof cell === "string"
      ? [cell]
      : cell !== null && typeof cell === "object" && cell._tag === "texts"
        ? cell.texts
        : [];
  if (open === undefined) return [];
  return texts.filter((one) => one.trim() !== "").map((text) => ({ text, url: open(text) }));
}

/** Whether a cell the definition marks as late says so now. */
export function avalonCellLate(
  { late }: Pick<AvalonEngineColumn, "late">,
  cell: AvalonEngineCell | undefined,
): boolean {
  if (late === undefined || cell === null || cell === undefined) return false;
  if (late !== true) return typeof cell === "string" && late.includes(cell);
  if (typeof cell === "object")
    return cell._tag === "money" && cell.amounts.some((one) => one.minor > 0);
  return cell === true || cell === "yes" || (typeof cell === "number" && cell > 0);
}

export function avalonCellLook(
  column: AvalonEngineColumn,
  cell: AvalonEngineCell | undefined,
  context: AvalonLookContext,
  tone: AvalonLookTone = "plain",
): AvalonCellLook {
  const text = avalonCellText(column.type, cell, context);
  const parts = partsOf(cell ?? null, context);
  const hidden = parts.length > 0 && parts.every((one) => one.id === null);
  return {
    name: column.name,
    label: column.label,
    role: avalonCellRole(column.type),
    text,
    tone: text === null || hidden ? "quiet" : tone,
    parts,
    column,
  };
}
