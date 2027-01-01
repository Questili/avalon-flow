import {
  avalonDueElsewhere,
  avalonTimeName,
  formatAvalonWhen,
} from "@t3tools/contracts/avalonWhen";
import { type M, mSource } from "gt-i18n";

import { avalonDaysFrom, avalonEngineToday } from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import type { AvalonLookContext } from "./lookTypes.ts";

/** From about here "due Dec 20" could be read as the next one. */
const NEEDS_YEAR = 183;

/** "12 days late": the one way a screen says how late something is. */
export const avalonDaysLateText = (days: number, m: M = mSource): string => m(COPY.daysLate(days));

export interface AvalonLateness {
  /** Whole days on the company's calendar; 0 for a time that passed earlier today. */
  readonly days: number;
  /** "12 days late", or "Late" when it was due earlier today. */
  readonly late: string;
  /** "due Dec 20", "due Dec 31, 4:00 PM". */
  readonly due: string;
}

/**
 * How late something is that was due on this day, or at this moment of the company's clock. Null
 * while that day isn't over where the company is; a passed time today is for the caller to know.
 */
export function avalonLateness(by: string, context: AvalonLookContext): AvalonLateness | null {
  const m = context.m ?? mSource;
  const day = by.slice(0, 10);
  const at = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(at)) return null;
  const days = avalonDaysFrom(day, avalonEngineToday(context));
  const isTimed = by.length > 10;
  if (days < 0 || (days === 0 && !isTimed)) return null;
  const elsewhere =
    !isTimed || context.zone === undefined
      ? undefined
      : avalonDueElsewhere(
          by,
          context.zone,
          context.readerZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          context.now,
          context.locale,
        );
  const time = isTimed
    ? [avalonTimeName(by, context.locale), elsewhere?.zone].filter(Boolean).join(" ")
    : null;
  if (days === 0 && time !== null && elsewhere?.sameDay !== false)
    return { days, late: m(COPY.late), due: m(COPY.dueEarlierToday(time)) };
  const date = formatAvalonWhen(at, days < NEEDS_YEAR ? "date" : "dateYear", {
    zone: "UTC",
    locale: context.locale,
  });
  return {
    days,
    late: days === 0 ? m(COPY.late) : avalonDaysLateText(days, m),
    due: m(COPY.dueOn(time === null ? date : m(COPY.dayAt(date, time)))),
  };
}

const ONLY_LATE = /^(?:over[ -]?due|late|past[ -]due)$/i;
/** Whether a definition's word for a late record says no more than how late it is does. */
export const avalonSaysOnlyLate = (word: string, m: M = mSource) =>
  ONLY_LATE.test(word.trim()) || word === m(COPY.late);
