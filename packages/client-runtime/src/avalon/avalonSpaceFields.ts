import {
  isCalendarDay,
  avalonSpaceValueKey,
  parseAvalonMoney,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { avalonMoneyDraft } from "./avalonLists.ts";
import { avalonLocalDay } from "./avalonWorkClients.ts";

export const avalonSpaceClearable = (list: AvalonSpaceList, name: string) =>
  name.startsWith("xSpace") ||
  (list.startsWith("list:") && !["title", "state", "owner"].includes(name));

export function avalonSpaceDraft(
  field: AvalonSpaceField,
  value: AvalonSpaceValue | undefined,
  zone?: string,
) {
  if (value && typeof value === "object" && "minor" in value) return avalonMoneyDraft(value, "");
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

export const avalonSpaceRollups = (
  row: AvalonSpaceRow,
  amount: (minor: number, currency: string | null) => string,
) =>
  Object.entries(row.rollups ?? {}).map(([key, { count, totals, value }]) => ({
    key,
    label: key
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/^./, (letter) => letter.toUpperCase()),
    count,
    totals:
      value == null
        ? totals.map((one) => {
            const formatted = amount(one.minor, one.currency);
            return totals.length > 1 && !formatted.includes(one.currency)
              ? one.currency + " " + formatted
              : formatted;
          })
        : [amount(value, null)],
  }));

export type SpaceOption = { readonly id: string; readonly name: string };
export type SpaceFiles = Readonly<Record<string, readonly SpaceOption[]>>;

export function spaceFileChanges(files: SpaceFiles) {
  const entries = Object.entries(files).filter(([, held]) => held.length > 0);
  return entries.length
    ? {
        files: Object.fromEntries(entries.map(([name, held]) => [name, held.map((one) => one.id)])),
      }
    : {};
}

export function spaceFileEdit(name: string, ids: readonly string[]) {
  return { values: {}, files: { [name]: ids.length ? ids : null } };
}
