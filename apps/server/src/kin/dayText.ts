import * as DateTime from "effect/DateTime";

import { DAY_MS } from "./durations.ts";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Every Monday and Friday at 09:00", for days as 0 (Sunday) to 6. */
export const everyText = (days: ReadonlyArray<number>, at: string) => {
  const names = [...new Set(days)].toSorted((a, b) => a - b).map((day) => DAYS[day] ?? "day");
  const on =
    names.length === 7
      ? "day"
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Every ${on} at ${at}`;
};

export const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
export const addDays = (day: string, days: number) =>
  DateTime.formatIsoDate(DateTime.makeUnsafe(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
