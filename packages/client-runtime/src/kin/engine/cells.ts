import {
  formatKinWhen,
  isCalendarDay,
  kinCurrency,
  type KinEngineCell,
  type KinEngineColumn,
  type KinEngineValueType,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";

import { KIN_DAY_MS } from "../kinDays.ts";
import { kinSpaceAmount, kinSpaceDay } from "../kinSpace.ts";
import { kinLocalDay } from "../kinWorkClients.ts";
import { KIN_ENGINE_COPY as COPY } from "./copy.ts";
import { kinFilePart } from "./files.ts";
import type {
  KinCellLook,
  KinCellPart,
  KinCellRole,
  KinLookContext,
  KinLookTone,
} from "./lookTypes.ts";

const resolver = (context: KinLookContext) => context.m ?? mSource;
const localeOf = (context: KinLookContext) => context.locale ?? "en-GB";

/** Today where the company is, as "2026-12-22". */
export const kinEngineToday = (context: KinLookContext) =>
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  kinLocalDay(new Date(context.now), context.zone ?? null);

/**
 * The reader's clock moved onto the day an answer is for, so every date on it is read against that
 * day and not against what this device thinks today is.
 */
export function kinEngineNow(today: string | undefined, now: number, zone?: string): number {
  if (today === undefined) return now;
  const off = (at: number) => kinDaysFrom(kinEngineToday({ now: at, zone }), today);
  const moved = now + off(now) * KIN_DAY_MS;
  // Near midnight an hour gained or lost on the way lands on the day beside it.
  return moved + off(moved) * 3_600_000;
}

export const kinDaysFrom = (from: string, to: string) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / KIN_DAY_MS);

/** The engine keeps a time as the company's wall clock, so no zone may move it. */
const HAS_ZONE = /(?:Z|[+-]\d\d:?\d\d)$/;
export function kinEngineTime(value: string, context: KinLookContext): string | null {
  if (!value.includes("T")) return null;
  const zoned = HAS_ZONE.test(value);
  const at = Date.parse(zoned ? value : `${value}Z`);
  if (Number.isNaN(at)) return null;
  return formatKinWhen(at, "time", {
    zone: zoned ? context.zone : "UTC",
    locale: context.locale,
  });
}

export function kinEngineDay(value: string, context: KinLookContext): string {
  const m = resolver(context);
  const day = value.slice(0, 10);
  if (!isCalendarDay(day)) return value;
  const away = kinDaysFrom(kinEngineToday(context), day);
  if (away === 0) return m(COPY.today);
  if (away === 1) return m(COPY.tomorrow);
  if (away === -1) return m(COPY.yesterday);
  return kinSpaceDay(day, {
    now: context.now,
    ...(context.zone === undefined ? {} : { zone: context.zone }),
    ...(context.locale === undefined ? {} : { locale: context.locale }),
  });
}

/** "Today, 11:00", "15 Dec". */
function kinEngineWhen(value: string, context: KinLookContext): string {
  const day = kinEngineDay(value, context);
  const time = kinEngineTime(value, context);
  return time === null ? day : resolver(context)(COPY.dayAt(day, time));
}

/** When something happened: "Just now", "5 minutes ago", "Yesterday, 4:10 pm". */
export function kinEngineMoment(at: number, context: KinLookContext): string {
  const m = resolver(context);
  const minutes = Math.floor((context.now - at) / 60_000);
  // A change made since the page's clock last moved is ahead of it.
  if (minutes < 1) return m(COPY.justNow);
  if (minutes < 60) return m(COPY.minutesAgo(minutes));
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  const day = kinEngineDay(kinLocalDay(new Date(at), context.zone ?? null), context);
  return m(
    COPY.dayAt(day, formatKinWhen(at, "time", { zone: context.zone, locale: context.locale })),
  );
}

/** "days" as one of them. A unit is written in the plural; one that is an abbreviation stays as it is. */
const singular = (unit: string) =>
  /^\p{L}{2,}[^su\P{L}]s$/u.test(unit) ? unit.replace(/(?<=x|ch|sh|ss)es$|s$/, "") : unit;

function numberText(
  value: number,
  type: Extract<KinEngineValueType, { readonly _tag: "number" }>,
  context: KinLookContext,
) {
  const text =
    type.places === undefined
      ? kinSpaceAmount(value, null, localeOf(context))
      : new Intl.NumberFormat(localeOf(context), {
          maximumFractionDigits: type.places,
        }).format(value);
  if (type.unit === undefined) return text;
  if (type.unit === "%") return `${text}%`;
  return `${text} ${value === 1 ? singular(type.unit) : type.unit}`;
}

/** Each currency as its own text; amounts in two currencies are never added up. */
export const kinAmountTexts = (cell: KinEngineCell, context: KinLookContext) =>
  cell !== null && typeof cell === "object" && cell._tag === "money"
    ? cell.amounts.map((one) =>
        kinSpaceAmount(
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
export function kinEvenMoney(
  context: KinLookContext,
  cells: Iterable<KinEngineCell | undefined>,
): KinLookContext {
  const cents = new Set(context.cents);
  for (const cell of cells)
    if (cell !== null && typeof cell === "object" && cell._tag === "money")
      for (const { minor, currency } of cell.amounts)
        if (minor % 10 ** kinCurrency(currency).decimals !== 0) cents.add(currency);
  return cents.size === 0 ? context : { ...context, cents };
}

function partsOf(cell: KinEngineCell, context: KinLookContext): ReadonlyArray<KinCellPart> {
  if (cell === null || typeof cell !== "object") return [];
  if (cell._tag === "people") return cell.who.map((one) => ({ id: one.id, text: one.name }));
  if (cell._tag === "files") return cell.files.map(kinFilePart);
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
export function kinCellText(
  type: KinEngineValueType,
  cell: KinEngineCell | undefined,
  context: KinLookContext,
): string | null {
  if (cell === null || cell === undefined || cell === "") return null;
  if (typeof cell === "boolean") return resolver(context)(cell ? COPY.yes : COPY.no);
  if (typeof cell === "number")
    return numberText(cell, type._tag === "number" ? type : { _tag: "number" }, context);
  if (typeof cell === "string") {
    if (type._tag === "date") return kinEngineWhen(cell, context);
    if (type._tag === "choice") return type.of.find((one) => one.id === cell)?.label ?? cell;
    return cell;
  }
  const texts =
    cell._tag === "money"
      ? kinAmountTexts(cell, context)
      : cell._tag === "texts"
        ? cell.texts
        : partsOf(cell, context).map((one) => one.text);
  if (texts.length === 0) return null;
  return texts.join(cell._tag === "money" ? " + " : ", ");
}

function kinCellRole(type: KinEngineValueType): KinCellRole {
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
export function kinCellReach(
  role: KinCellRole,
  cell: KinEngineCell | undefined,
  mapUrl: (query: string) => string,
): ReadonlyArray<{ readonly text: string; readonly url: string }> {
  const urlOf: Partial<Record<KinCellRole, (text: string) => string>> = {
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
export function kinCellLate(
  { late }: Pick<KinEngineColumn, "late">,
  cell: KinEngineCell | undefined,
): boolean {
  if (late === undefined || cell === null || cell === undefined) return false;
  if (late !== true) return typeof cell === "string" && late.includes(cell);
  if (typeof cell === "object")
    return cell._tag === "money" && cell.amounts.some((one) => one.minor > 0);
  return cell === true || cell === "yes" || (typeof cell === "number" && cell > 0);
}

export function kinCellLook(
  column: KinEngineColumn,
  cell: KinEngineCell | undefined,
  context: KinLookContext,
  tone: KinLookTone = "plain",
): KinCellLook {
  const text = kinCellText(column.type, cell, context);
  const parts = partsOf(cell ?? null, context);
  const hidden = parts.length > 0 && parts.every((one) => one.id === null);
  return {
    name: column.name,
    label: column.label,
    role: kinCellRole(column.type),
    text,
    tone: text === null || hidden ? "quiet" : tone,
    parts,
    column,
  };
}
