import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import { avalonOddDay, type AvalonOddDay } from "@t3tools/contracts/avalonOddDay";
import { mSource } from "gt-i18n";

import { avalonSpaceDay } from "../avalonSpace.ts";
import { avalonEngineToday } from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import { pickedOn, type AvalonEngineDraft, type AvalonToldForms } from "./forms.ts";
import type { AvalonLookContext } from "./lookTypes.ts";

const said = (day: string, look: AvalonLookContext) =>
  avalonSpaceDay(day, {
    now: look.now,
    ...(look.zone === undefined ? {} : { zone: look.zone }),
    ...(look.locale === undefined ? {} : { locale: look.locale }),
  });

const isAhead = ({ day, before }: AvalonOddDay, look: AvalonLookContext) =>
  before === undefined && day > avalonEngineToday(look);

/** What is odd about a day, a plain sentence each. It may still be right. */
const linesOf = (odd: AvalonOddDay, look: AvalonLookContext): ReadonlyArray<string> => {
  const m = look.m ?? mSource;
  const { before, years } = odd;
  const day = said(odd.day, look);
  return [
    ...(isAhead(odd, look) ? [m(COPY.dayAhead(day))] : []),
    ...(before === undefined ? [] : [m(COPY.dayBefore(day, before.title, said(before.day, look)))]),
    ...(years === undefined ? [] : [m(COPY.dayYear(day, years.day, years.number))]),
  ];
};
/** The same beside its field. */
export const avalonOddDaySays = (odd: AvalonOddDay, look: AvalonLookContext): string =>
  linesOf(odd, look).join(" ");

/**
 * The same look with the clock as it is now. A page is drawn for the day it was read on, and one left
 * open past midnight would call today a day that hasn't come.
 */
export const avalonLookNow = (look: AvalonLookContext, now: number): AvalonLookContext => ({
  ...look,
  now: Math.max(look.now, now),
});
/** Said only where the host knows it is so: a quote that goes out changes nothing paid or owed. */
const countsLine = (days: ReadonlyArray<AvalonOddDay>, look: AvalonLookContext) =>
  days.some((one) => one.counts === true && isAhead(one, look))
    ? [(look.m ?? mSource)(COPY.countsNow)]
    : [];

/** The days on a form that may be a slip, by field. A change says nothing of a day it leaves alone. */
export const avalonFormOddDays = (
  doable: Pick<AvalonEngineDoable, "id" | "asks">,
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
      const { by, counts, drawn = [] } = happened;
      const isDrawn = drawn.some((link) => pickedOn(draft, link) !== null);
      const after =
        by !== undefined && forms.has(by)
          ? forms.get(by)?.asks.find((one) => one.name === name)?.happened?.after
          : happened.after;
      const odd = avalonOddDay(
        day,
        avalonEngineToday(look),
        isDrawn ? undefined : after,
        counts === true,
        happened.number,
      );
      return odd === undefined ? [] : [[name, odd] as const];
    }),
  );

/**
 * The fields that would say why a day is before what it is for, such as the advance a payment comes
 * from. They are asked for beside such a day, and not behind "More details".
 */
export const avalonSettlesDay = (
  doable: Pick<AvalonEngineDoable, "asks">,
  odd: ReadonlyMap<string, AvalonOddDay>,
  draft: AvalonEngineDraft,
): ReadonlySet<string> =>
  new Set(
    doable.asks.flatMap(({ name, happened }) =>
      (happened?.drawn ?? []).filter(
        (link) => odd.get(name)?.before !== undefined || pickedOn(draft, link) !== null,
      ),
    ),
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
  odd: ReadonlyMap<string, AvalonOddDay>,
  agreed: string | null,
  look: AvalonLookContext,
  /** What the button that saves says. */
  action: string,
  /** How many it is saved on, where that is several at once. */
  many?: { readonly count: number; readonly what: string },
): AvalonOddDayAsk | null => {
  const m = look.m ?? mSource;
  const key = keyOf(odd);
  const [field] = odd.keys();
  const [title, ...others] = [...odd.values()].flatMap((one) => linesOf(one, look));
  if (field === undefined || title === undefined || key === agreed) return null;
  return {
    key,
    field,
    title,
    detail: [
      ...others,
      ...countsLine([...odd.values()], look),
      m(many === undefined ? COPY.dayAnyway : COPY.dayAnywayFor(many.count, many.what)),
    ].join(" "),
    action,
    cancel: m(COPY.changeDay),
  };
};

/** On an agent's card, above its buttons. A day that has come since says nothing any more. */
export const avalonCardOddDays = (
  days: ReadonlyArray<AvalonOddDay>,
  /** The company's own zone, once it is known: a day comes there, not where this device is. */
  look: Omit<AvalonLookContext, "zone"> & { readonly zone: string | null | undefined },
): string | null => {
  const at = { ...look, zone: look.zone ?? undefined };
  const lines = days.flatMap((one) => linesOf(one, at));
  if (lines.length === 0) return null;
  return [...new Set([...lines, ...countsLine(days, at)])].join(" ");
};

/** Above an import's rows: days in the file that haven't come yet, by the field they are for. */
export const avalonImportAhead = (
  ahead:
    | ReadonlyArray<{
        readonly label: string;
        readonly count: number;
        readonly row: number;
        readonly day: string;
        readonly counts?: true | undefined;
      }>
    | undefined,
  look: AvalonLookContext,
): ReadonlyArray<string> => {
  const m = look.m ?? mSource;
  return (ahead ?? []).map(({ label, count, row, day, counts }) =>
    [
      m(COPY.rowsAhead(count, label, row, said(day, look))),
      ...(counts === true ? [m(COPY.countsNow)] : []),
    ].join(" "),
  );
};
