import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import { avalonOddDay, type AvalonOddDay } from "@t3tools/contracts/avalonOddDay";
import { mSource } from "gt-i18n";

import { avalonSpaceDay } from "../avalonSpace.ts";
import { avalonEngineToday } from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import { avalonFormSave, type AvalonEngineDraft, type AvalonToldForms } from "./forms.ts";
import type { AvalonLookContext } from "./lookTypes.ts";

const said = (day: string, look: AvalonLookContext) =>
  avalonSpaceDay(day, {
    now: look.now,
    ...(look.zone === undefined ? {} : { zone: look.zone }),
    ...(look.locale === undefined ? {} : { locale: look.locale }),
  });

/** What is odd about a day, in one plain sentence. It may still be right. */
export const avalonOddDaySays = (
  { day, before }: AvalonOddDay,
  look: AvalonLookContext,
): string => {
  const m = look.m ?? mSource;
  return m(
    before === undefined
      ? COPY.dayAhead(said(day, look))
      : COPY.dayBefore(said(day, look), before.title, said(before.day, look)),
  );
};

/** The days on a form that may be a slip, by field. A change says nothing of a day it leaves alone. */
export const avalonFormOddDays = (
  doable: AvalonEngineDoable,
  start: AvalonEngineDraft,
  draft: AvalonEngineDraft,
  /** This form as it opens on each record picked on it. */
  forms: AvalonToldForms,
  look: AvalonLookContext,
): ReadonlyMap<string, AvalonOddDay> =>
  new Map(
    doable.asks.flatMap(({ name, happened }) => {
      const day = draft[name];
      if (happened === undefined || typeof day !== "string" || day === "") return [];
      if (doable.id === "edit" && day === start[name]) return [];
      const { by } = happened;
      const after =
        by !== undefined && forms.has(by)
          ? forms.get(by)?.asks.find((one) => one.name === name)?.happened?.after
          : happened.after;
      const odd = avalonOddDay(day, avalonEngineToday(look), after);
      return odd === undefined ? [] : [[name, odd] as const];
    }),
  );

/** Tells one answer from another: the same day is asked about once. */
const keyOf = (odd: ReadonlyMap<string, AvalonOddDay>) => JSON.stringify([...odd]);

export interface AvalonOddDayAsk {
  /** Kept once they say yes, so a second save doesn't ask again. */
  readonly key: string;
  /** Where "Change the day" goes back to. */
  readonly field: string;
  readonly title: string;
  readonly detail: string;
  readonly action: string;
  readonly cancel: string;
}
/** The one question before a day like that is saved. Null when there is none, or it was answered. */
export const avalonOddDayAsk = (
  doable: AvalonEngineDoable,
  odd: ReadonlyMap<string, AvalonOddDay>,
  agreed: string | null,
  look: AvalonLookContext,
  action?: string,
): AvalonOddDayAsk | null => {
  const m = look.m ?? mSource;
  const [first, ...others] = odd;
  const key = keyOf(odd);
  if (first === undefined || key === agreed) return null;
  const [field, day] = first;
  return {
    key,
    field,
    title: avalonOddDaySays(day, look),
    detail: [
      ...others.map(([, one]) => avalonOddDaySays(one, look)),
      ...([...odd.values()].some((one) => one.before === undefined) ? [m(COPY.countsNow)] : []),
      m(COPY.dayAnyway),
    ].join(" "),
    action: action ?? avalonFormSave(doable, m),
    cancel: m(COPY.changeDay),
  };
};

/** On an agent's card, above its buttons. A day that has come since says nothing any more. */
export const avalonCardOddDays = (
  days: ReadonlyArray<AvalonOddDay>,
  look: AvalonLookContext,
): string | null => {
  const m = look.m ?? mSource;
  const still = days.filter(
    ({ day, before }) => before !== undefined || day > avalonEngineToday(look),
  );
  if (still.length === 0) return null;
  return [
    ...new Set([
      ...still.map((one) => avalonOddDaySays(one, look)),
      ...(still.some((one) => one.before === undefined) ? [m(COPY.countsNow)] : []),
    ]),
  ].join(" ");
};

/** Above an import's rows: days in the file that haven't come yet, by the field they are for. */
export const avalonImportAhead = (
  ahead:
    | ReadonlyArray<{
        readonly label: string;
        readonly count: number;
        readonly line: number;
        readonly day: string;
      }>
    | undefined,
  look: AvalonLookContext,
): ReadonlyArray<string> => {
  const m = look.m ?? mSource;
  return (ahead ?? []).map(
    ({ label, count, line, day }) =>
      `${m(COPY.rowsAhead(count, label, line, said(day, look)))} ${m(COPY.countsNow)}`,
  );
};
