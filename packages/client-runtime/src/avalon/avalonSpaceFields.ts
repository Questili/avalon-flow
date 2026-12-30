import {
  avalonLocalFigure,
  formatAvalonMoney,
  parseAvalonMoney,
} from "@t3tools/contracts/avalonCurrency";
import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import {
  avalonSpaceValueKey,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceValue,
} from "@t3tools/contracts/avalonSpace";
import * as DateTime from "effect/DateTime";
import { avalonLocalDay } from "./avalonWorkClients.ts";
import { avalonReadNumber } from "./engine/forms.ts";

export const avalonSpaceClearable = (list: AvalonSpaceList, name: string) =>
  name.startsWith("xSpace") ||
  (list.startsWith("list:") && !["title", "state", "owner"].includes(name));

export function avalonSpaceDraft(
  field: AvalonSpaceField,
  value: AvalonSpaceValue | undefined,
  zone: string | undefined,
  locale: string,
) {
  if (value && typeof value === "object" && "minor" in value)
    return formatAvalonMoney(value.minor, value.currency, { locale });
  if (
    field.kind === "date" &&
    typeof value === "string" &&
    !isCalendarDay(value) &&
    Number.isFinite(Date.parse(value))
  )
    return avalonLocalDay(DateTime.toDateUtc(DateTime.makeUnsafe(value)), zone);
  const draft = avalonSpaceValueKey(value) ?? "";
  return field.kind === "number" ? avalonLocalFigure(draft, locale) : draft;
}

function avalonSpaceMoney(text: string, currency?: string, locale?: string) {
  const result = parseAvalonMoney(text, currency ?? "", { locale });
  return "money" in result && result.money.minor >= 0 ? result.money : null;
}

/** An amount as it will be read, "₹25,00,000" for "2500000", so a zero too many is seen before it is saved. */
export function avalonAmountTyped(text: string, currency: string | undefined, locale?: string) {
  if (!/\d{5}|\d\s*cr\b|(?<![\d.,])\d{1,3}[.,]\d{3}(?![\d.,])/i.test(text)) return null;
  const read = parseAvalonMoney(text.trim(), currency ?? "", { locale });
  return "money" in read
    ? formatAvalonMoney(read.money.minor, read.money.currency, {
        cents: "some",
        ...(locale === undefined ? {} : { locale }),
      })
    : null;
}

export function avalonSpaceEdit(
  field: AvalonSpaceField,
  raw: string,
  currency: string | undefined,
  locale: string,
) {
  const text = raw.trim();
  if (!text) return { [field.name]: null };
  if (field.kind === "money") {
    const money = avalonSpaceMoney(text, currency, locale);
    return money && { [field.name]: money };
  }
  if (field.kind === "number") {
    const number = avalonReadNumber(text, locale);
    return number === null ? null : { [field.name]: number };
  }
  if (field.kind === "date" && !isCalendarDay(text)) return null;
  return { [field.name]: text };
}

export type SpaceOption = { readonly id: string; readonly name: string };
export type SpaceFiles = Readonly<Record<string, readonly SpaceOption[]>>;
