import { kinCivilDay } from "./kinDays.ts";

/** Date fields and the check-in clock share the company calendar. */
export const kinLocalDay = (date: Date, zone: string | null = null, back = 0) => {
  const day = kinCivilDay(date, zone);
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
};

export { kinSeesClients } from "./kinSeesClients.ts";
