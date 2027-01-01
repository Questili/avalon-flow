import { avalonOddDay, type AvalonOddDay } from "@t3tools/contracts/avalonOddDay";

import type { C, CKind } from "../lang.ts";
import type { Raw, RawRow } from "../types.ts";

/** The day a record of this kind goes out: what the move that gives its number asks for. */
const goesOutOn = (kind: CKind): string | undefined =>
  Object.values(kind.fields)
    .flatMap(({ d }) => (d.type === "serial" && d.at ? (kind.d.moves?.[d.at]?.asks ?? []) : []))
    .find((name) => kind.fields[name]?.ty.t === "date");

/**
 * Whether a date is the day something happened, and not one that is planned: what a form fills in
 * as today on an entry only ever added, on a bill, or at the step that sends a record out.
 */
export const isHappened = (kind: CKind, name: string): boolean => {
  const field = kind.fields[name];
  return (
    field?.ty.t === "date" &&
    field.suggest?.op === "today" &&
    (kind.d.posted === true || kind.d.takes?.bills?.day === name || goesOutOn(kind) === name)
  );
};

/** What an entry in a ledger is for, where that went out first: a payment's invoice, and its day. */
export const goesAfter = (c: C, kind: CKind) => {
  if (kind.d.posted !== true) return undefined;
  for (const { name, ty, d } of Object.values(kind.fields)) {
    const to = ty.t === "link" && d.need ? c.kinds[ty.to] : undefined;
    const day = to && goesOutOn(to);
    if (day !== undefined) return { link: name, day };
  }
  return undefined;
};

/** The days these cells would save that may be a slip, by field. `first` is what they are for. */
export const oddDaysIn = (
  c: C,
  kindName: string,
  cells: Readonly<Record<string, Raw>>,
  today: string,
  first?: { readonly row: Pick<RawRow, "cells">; readonly title: string },
): ReadonlyArray<AvalonOddDay & { readonly field: string }> => {
  const kind = c.kinds[kindName];
  if (kind === undefined) return [];
  const on = first?.row.cells[goesAfter(c, kind)?.day ?? ""];
  const after = first && typeof on === "string" ? { day: on, title: first.title } : undefined;
  return Object.keys(kind.fields).flatMap((field) => {
    const day = cells[field];
    const odd =
      typeof day === "string" && isHappened(kind, field)
        ? avalonOddDay(day, today, after)
        : undefined;
    return odd === undefined ? [] : [{ ...odd, field }];
  });
};
