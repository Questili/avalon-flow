import {
  isCalendarDay,
  avalonSpaceValueKey,
  formatAvalonMoney,
  parseAvalonMoney,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceValue,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { avalonLocalDay } from "./avalonWorkClients.ts";

export const avalonSpaceClearable = (list: AvalonSpaceList, name: string) =>
  name.startsWith("xSpace") ||
  (list.startsWith("list:") && !["title", "state", "owner"].includes(name));

export function avalonSpaceDraft(
  field: AvalonSpaceField,
  value: AvalonSpaceValue | undefined,
  zone?: string,
) {
  if (value && typeof value === "object" && "minor" in value)
    return formatAvalonMoney(value.minor, value.currency);
  if (
    field.kind === "date" &&
    typeof value === "string" &&
    !isCalendarDay(value) &&
    Number.isFinite(Date.parse(value))
  )
    return avalonLocalDay(DateTime.toDateUtc(DateTime.makeUnsafe(value)), zone);
  return avalonSpaceValueKey(value) ?? "";
}

export function avalonSpaceMoney(text: string, currency?: string) {
  const result = parseAvalonMoney(text, currency ?? "");
  return "money" in result && result.money.minor >= 0 ? result.money : null;
}

/** A long amount as it will be read, "₹25,00,000" for "2500000", so a zero too many is seen before it is saved. */
export function avalonAmountTyped(text: string, currency: string | undefined) {
  const money = /\d{5}/.test(text) ? avalonSpaceMoney(text.trim(), currency) : null;
  return money && formatAvalonMoney(money.minor, money.currency, { cents: "some" });
}

export function avalonSpaceEdit(field: AvalonSpaceField, raw: string, currency?: string) {
  const text = raw.trim();
  if (!text) return { [field.name]: null };
  if (field.kind === "money") {
    const money = avalonSpaceMoney(text, currency);
    return money && { [field.name]: money };
  }
  if (field.kind === "date" && !isCalendarDay(text)) return null;
  return { [field.name]: text };
}

export type SpaceOption = { readonly id: string; readonly name: string };
export type SpaceFiles = Readonly<Record<string, readonly SpaceOption[]>>;
