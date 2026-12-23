import { avalonCivilDay } from "./avalonDays.ts";

/** Date fields and the check-in clock share the company calendar. */
export const avalonLocalDay = (date: Date, zone: string | null = null, back = 0) => {
  const day = avalonCivilDay(date, zone);
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
};
