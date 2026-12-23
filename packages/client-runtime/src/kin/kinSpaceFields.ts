import {
  isCalendarDay,
  kinSpaceValueKey,
  formatKinMoney,
  parseKinMoney,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceValue,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { kinLocalDay } from "./kinWorkClients.ts";

export const kinSpaceClearable = (list: KinSpaceList, name: string) =>
  name.startsWith("xSpace") ||
  (list.startsWith("list:") && !["title", "state", "owner"].includes(name));

export function kinSpaceDraft(
  field: KinSpaceField,
  value: KinSpaceValue | undefined,
  zone?: string,
) {
  if (value && typeof value === "object" && "minor" in value)
    return formatKinMoney(value.minor, value.currency);
  if (
    field.kind === "date" &&
    typeof value === "string" &&
    !isCalendarDay(value) &&
    Number.isFinite(Date.parse(value))
  )
    return kinLocalDay(DateTime.toDateUtc(DateTime.makeUnsafe(value)), zone);
  return kinSpaceValueKey(value) ?? "";
}

export function kinSpaceMoney(text: string, currency?: string) {
  const result = parseKinMoney(text, currency ?? "");
  return "money" in result && result.money.minor >= 0 ? result.money : null;
}

/** A long amount as it will be read, "₹25,00,000" for "2500000", so a zero too many is seen before it is saved. */
export function kinAmountTyped(text: string, currency: string | undefined) {
  const money = /\d{5}/.test(text) ? kinSpaceMoney(text.trim(), currency) : null;
  return money && formatKinMoney(money.minor, money.currency, { cents: "some" });
}

export function kinSpaceEdit(field: KinSpaceField, raw: string, currency?: string) {
  const text = raw.trim();
  if (!text) return { [field.name]: null };
  if (field.kind === "money") {
    const money = kinSpaceMoney(text, currency);
    return money && { [field.name]: money };
  }
  if (field.kind === "date" && !isCalendarDay(text)) return null;
  return { [field.name]: text };
}

export type SpaceOption = { readonly id: string; readonly name: string };
export type SpaceFiles = Readonly<Record<string, readonly SpaceOption[]>>;
