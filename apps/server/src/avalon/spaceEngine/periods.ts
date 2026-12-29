import * as DateTime from "effect/DateTime";

export type PeriodSpan = { readonly from: string; readonly before: string };

const shiftDays = (day: string, days: number) =>
  DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(day), { days }));

const shiftMonth = (today: string, delta: number) => {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + delta;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}-01`;
};

/** Named periods for Space figures (`from` inclusive, `before` exclusive), on the company's calendar. */
const PERIODS = {
  today: { label: "Today", span: (t: string) => ({ from: t, before: shiftDays(t, 1) }) },
  this_week: {
    label: "Last 7 days",
    span: (t: string) => ({ from: shiftDays(t, -6), before: shiftDays(t, 1) }),
  },
  last_week: {
    label: "7 days ending yesterday",
    span: (t: string) => ({ from: shiftDays(t, -7), before: t }),
  },
  this_month: {
    label: "This month",
    span: (t: string) => ({ from: `${t.slice(0, 7)}-01`, before: shiftMonth(t, 1) }),
  },
  last_month: {
    label: "Last month",
    span: (t: string) => ({ from: shiftMonth(t, -1), before: `${t.slice(0, 7)}-01` }),
  },
  this_year: {
    label: "This year",
    span: (t: string) => ({
      from: `${t.slice(0, 4)}-01-01`,
      before: `${Number(t.slice(0, 4)) + 1}-01-01`,
    }),
  },
} as const;

export type FigurePeriod = keyof typeof PERIODS;
export const FIGURE_PERIODS = Object.keys(PERIODS) as ReadonlyArray<FigurePeriod>;
export const isFigurePeriod = (word: string): word is FigurePeriod => Object.hasOwn(PERIODS, word);
export const periodSpan = (period: string, today: string): PeriodSpan | undefined =>
  isFigurePeriod(period) ? PERIODS[period].span(today) : undefined;
export const periodLabel = (period: string): string | undefined =>
  isFigurePeriod(period) ? PERIODS[period].label : undefined;
