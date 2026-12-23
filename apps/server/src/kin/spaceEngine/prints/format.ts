// format.ts: one value of a record as it reads on a printed page.
import { formatKinMoney, formatKinWhen } from "@t3tools/contracts";

import type { CKind, T } from "../lang.ts";
import { cellOf, stageLabels, typeIn, type Lookup } from "../service/shapes.ts";
import { labelOf, optionLabel, readable } from "../service/words.ts";
import type { Raw } from "../types.ts";

export const formatIsoDay = (day: string, locale: string): string => {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (parts === null) return day;
  const ms = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return formatKinWhen(ms, "dateYear", { zone: "UTC", locale });
};

const formatDateTime = (value: string, locale: string, zone: string): string => {
  const parsed = Date.parse(
    value.endsWith("Z") || /[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`,
  );
  if (Number.isNaN(parsed)) return value;
  return formatKinWhen(parsed, "dateTimeYear", { zone, locale });
};

const formatNumber = (value: number, type: Extract<T, { t: "num" }>, locale: string): string => {
  const places = type.places ?? 0;
  const text = new Intl.NumberFormat(locale, {
    maximumFractionDigits: places,
  }).format(value);
  if (!type.unit) return text;
  return type.unit === "%" ? `${text}%` : `${text} ${type.unit}`;
};

/** Nothing to say: no answer, or an amount that comes to nothing. */
export const saysNothing = (type: T, raw: Raw | undefined): boolean => {
  if (raw === null || raw === undefined || raw === "") return true;
  if (type.t === "num") return raw === 0;
  if (type.t === "money") {
    if (typeof raw === "number") return raw === 0;
    if (typeof raw === "object" && !Array.isArray(raw))
      return Object.values(raw).every((minor) => minor === 0);
  }
  return false;
};

export const formatPrintValue = (
  kind: CKind,
  name: string,
  raw: Raw | undefined,
  currency: string | null,
  lookup: Lookup,
  locale: string,
  zone: string,
): string | null => {
  const type = typeIn(kind, name);
  if (type === undefined || raw === null || raw === undefined) return null;
  const cell = cellOf(type, raw, currency, lookup);
  if (cell === null) return null;
  switch (type.t) {
    case "money": {
      if (typeof cell !== "object" || cell._tag !== "money") return null;
      if (cell.amounts.length === 0)
        return formatKinMoney(0, currency ?? lookup.home, { cents: "always" });
      return cell.amounts
        .map((one) => formatKinMoney(one.minor, one.currency, { cents: "always" }))
        .join(" · ");
    }
    case "date": {
      if (typeof cell !== "string" || cell.trim() === "") return null;
      return type.time ? formatDateTime(cell, locale, zone) : formatIsoDay(cell, locale);
    }
    case "num":
      return typeof cell === "number" ? formatNumber(cell, type, locale) : null;
    case "choice": {
      if (typeof cell !== "string" || cell === "") return null;
      if (name === "stage")
        return stageLabels(kind).find((one) => one.id === cell)?.label ?? readable(cell);
      return optionLabel(cell, kind.d.fields[name] as never);
    }
    case "bool":
      return cell === true ? "Yes" : "No";
    case "link":
    case "links": {
      if (typeof cell !== "object" || cell._tag !== "links" || cell.to.length === 0) return null;
      return cell.to.map((one) => one.title).join(", ");
    }
    case "person":
    case "people": {
      if (typeof cell !== "object" || cell._tag !== "people" || cell.who.length === 0) return null;
      return cell.who.map((one) => one.name).join(", ");
    }
    case "texts": {
      if (typeof cell !== "object" || cell._tag !== "texts" || cell.texts.length === 0) return null;
      return cell.texts.join(", ");
    }
    case "file":
    case "files":
      return null;
    default: {
      const text = String(cell).trim();
      return text === "" ? null : text;
    }
  }
};

const wordsOf = (kind: CKind, name: string) => {
  const from = kind.d.fields[name] ?? kind.d.values?.[name];
  return typeof from === "object" ? (from as { words?: unknown }) : undefined;
};

/** What a field or value is called. */
export const nameOf = (kind: CKind, name: string) => labelOf(name, wordsOf(kind, name));
