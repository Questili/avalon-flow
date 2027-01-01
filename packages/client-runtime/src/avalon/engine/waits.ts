import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import type { AvalonOpenItem, AvalonOpenRead } from "@t3tools/contracts/avalonOpen";
import {
  formatAvalonWhen,
  avalonDueElsewhere,
  avalonTimeName,
} from "@t3tools/contracts/avalonWhen";
import { mSource } from "gt-i18n";

import { avalonEngineToday } from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import { avalonLateness } from "./late.ts";
import type { AvalonLookContext } from "./lookTypes.ts";

const EMPTY_ITEMS: ReadonlyArray<AvalonEngineWaitItem> = [];
const EMPTY_BATCHES: ReadonlyArray<AvalonOpenBillBatch> = [];
const EMPTY_BY_SPACE: Readonly<Record<string, number>> = {};

export type AvalonOpenBillBatch = Extract<AvalonOpenItem, { readonly _tag: "billBatch" }>;

export interface AvalonOpenSpaceWaitsSummary {
  readonly items: ReadonlyArray<AvalonEngineWaitItem>;
  /** What an open question is about, by the question's waiting id: said on its row, in no count. */
  readonly asked: ReadonlyMap<string, AvalonEngineWaitItem>;
  readonly total: number;
  readonly bySpace: Readonly<Record<string, number>>;
  /** Batches of scanned bills still to be decided on; in `total` too. */
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
}

const NONE_ASKED: ReadonlyMap<string, AvalonEngineWaitItem> = new Map();
const EMPTY_SPACE_WAITS: AvalonOpenSpaceWaitsSummary = {
  items: EMPTY_ITEMS,
  asked: NONE_ASKED,
  total: 0,
  bySpace: EMPTY_BY_SPACE,
  batches: EMPTY_BATCHES,
};

const allSpaceWaits = (read: AvalonOpenRead) =>
  read.rows.flatMap((row) => (row.item._tag === "spaceWait" ? [row.item.wait] : []));

/** Waiting records from live Spaces that have a row of their own, in server priority order. */
export function avalonOpenSpaceWaits(
  read: AvalonOpenRead | null | undefined,
): ReadonlyArray<AvalonEngineWaitItem> {
  if (read == null) return EMPTY_ITEMS;
  const items = allSpaceWaits(read).filter((item) => item.asked === undefined);
  return items.length === 0 ? EMPTY_ITEMS : items;
}

const avalonAskedSpaceWaits = (read: AvalonOpenRead) =>
  new Map(
    allSpaceWaits(read).flatMap((item) => (item.asked === undefined ? [] : [[item.asked, item]])),
  );

const avalonOpenBillBatches = (read: AvalonOpenRead): ReadonlyArray<AvalonOpenBillBatch> => {
  const batches = read.rows.flatMap((row) => (row.item._tag === "billBatch" ? [row.item] : []));
  return batches.length === 0 ? EMPTY_BATCHES : batches;
};

const NONE_OPEN: ReadonlySet<string> = new Set();
/** How many rows Home opens with for Spaces and scanned bills: the number says what is seen there. */
export function avalonOpenSpaceWaitCount(read: AvalonOpenRead | null | undefined): number {
  if (read == null) return 0;
  return (
    avalonSpaceWaitRows(avalonOpenSpaceWaits(read), NONE_OPEN, ownRowCounts(read)).length +
    avalonOpenBillBatches(read).length
  );
}

/** Per-Space count of records waiting on the viewer: which Spaces a bar starts with. */
export function avalonOpenSpaceCounts(
  read: AvalonOpenRead | null | undefined,
): Readonly<Record<string, number>> {
  if (read == null) return EMPTY_BY_SPACE;
  if (read.counts.spaces !== undefined) return read.counts.spaces;
  const items = avalonOpenSpaceWaits(read);
  if (items.length === 0) return EMPTY_BY_SPACE;
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.space] = (counts[item.space] ?? 0) + 1;
  return counts;
}

/** The same count without those that stand under an open question. */
const ownRowCounts = (read: AvalonOpenRead): Readonly<Record<string, number>> => {
  const counts = { ...avalonOpenSpaceCounts(read) };
  for (const { space } of avalonAskedSpaceWaits(read).values())
    if (counts[space] !== undefined) counts[space] -= 1;
  return counts;
};

export function avalonOpenSpaceWaitsSummary(
  read: AvalonOpenRead | null | undefined,
): AvalonOpenSpaceWaitsSummary {
  if (read == null) return EMPTY_SPACE_WAITS;
  const items = avalonOpenSpaceWaits(read);
  const total = avalonOpenSpaceWaitCount(read);
  const batches = avalonOpenBillBatches(read);
  const bySpace = ownRowCounts(read);
  const asked = avalonAskedSpaceWaits(read);
  if (items.length === 0 && total === 0 && asked.size === 0) return EMPTY_SPACE_WAITS;
  return { items, asked, total, bySpace, batches };
}

const formatDay = (
  by: string,
  { locale, now, zone }: Pick<AvalonLookContext, "locale" | "now" | "zone">,
  timeZone = "",
) => {
  const day = by.slice(0, 10);
  const parsed = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed)) return by;
  const style = day.slice(0, 4) === formatAvalonWhen(now, "year", { zone }) ? "date" : "dateYear";
  const text = formatAvalonWhen(parsed, style, { zone: "UTC", locale });
  return by.length > 10 ? `${text} at ${avalonTimeName(by, locale)}${timeZone}` : text;
};

type DueContext = Pick<AvalonLookContext, "now" | "zone" | "readerZone" | "locale" | "m">;

/** What a waiting record goes by: its own title, or whom it is for with its number kept apart. */
export const avalonSpaceWaitName = (
  item: AvalonEngineWaitItem,
): { readonly title: string; readonly number: string | undefined } =>
  item.for === undefined
    ? { title: item.title, number: undefined }
    : { title: item.for, number: item.title };

/**
 * How late something is and when it was due, as a row under Notifications says it. `zone` is the
 * company's: a day is over when it is over there.
 */
function dueParts(
  item: Pick<AvalonEngineWaitItem, "zone" | "late" | "dueToday"> & { readonly by: string },
  context: DueContext,
): { readonly late: string | null; readonly due: string } {
  const { by } = item;
  const isTimed = by.length > 10;
  const company = { ...context, zone: item.zone ?? context.zone };
  // Until the company's zone is known its day is a guess, and the host's own word stands.
  const isGuess = company.zone === undefined;
  const since = (isTimed || isGuess) && !item.late ? null : avalonLateness(by, company);
  if (since !== null) return { late: since.late, due: since.due };
  if (isGuess && item.late) {
    const m = context.m ?? mSource;
    const day = formatDay(by, company);
    return { late: m(COPY.late), due: m(COPY.dueOn(day)) };
  }
  const at = isTimed ? avalonTimeName(by, context.locale) : null;
  const elsewhere =
    item.zone === undefined
      ? undefined
      : avalonDueElsewhere(
          by,
          item.zone,
          context.readerZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          context.now,
          context.locale,
        );
  const zone = elsewhere === undefined ? "" : ` ${elsewhere.zone}`;
  const isToday = item.dueToday || (!isTimed && by === avalonEngineToday(company));
  return {
    late: null,
    due:
      isToday && elsewhere?.sameDay !== false
        ? at === null
          ? "Due today"
          : `Due today at ${at}${zone}`
        : `Due ${formatDay(by, company, zone)}`,
  };
}

/** One waiting record's line: how late it is, when it was due, then where it is and why it waits. */
export function avalonSpaceWaitParts(
  item: AvalonEngineWaitItem,
  context: DueContext,
): { readonly late: string | null; readonly due: string | null; readonly rest: string } {
  const { by } = item;
  const { number } = avalonSpaceWaitName(item);
  const rest = [number, item.of === item.for ? undefined : item.of, item.spaceName, item.say]
    .filter(Boolean)
    .join(" · ");
  return by === undefined
    ? { late: null, due: null, rest }
    : { ...dueParts({ ...item, by }, context), rest };
}

/** An update's name and line: one that something is due says so as its record's own row does. */
export function avalonNewsLine(
  item: AvalonBellItem,
  context: DueContext,
): { readonly title: string; readonly late: string | null; readonly rest: string } {
  const { title } = item;
  if (item.due === undefined) return { title, late: null, rest: item.line };
  const { for: whom, of } = item.due;
  const { late, due } = dueParts(item.due, context);
  const number = whom === undefined ? undefined : title;
  return {
    title: whom ?? title,
    late,
    rest: [due, number, of, item.said].filter(Boolean).join(" · "),
  };
}

export function avalonSpaceWaitDetail(item: AvalonEngineWaitItem, context: DueContext): string {
  const { late, due, rest } = avalonSpaceWaitParts(item, context);
  return [late, due, rest].filter(Boolean).join(" · ");
}

/** Of a longer name, this much: the question's row has two lines, and its number comes last. */
const ASKED_NAME = 40;
/** The record a question's row is about, which its name there opens, and what is said of it. */
export function avalonAskedRecord(item: AvalonEngineWaitItem | undefined, context: DueContext) {
  if (item === undefined) return null;
  const { late, due } = avalonSpaceWaitParts(item, context);
  const { space, recordId } = item;
  const { title, number } = avalonSpaceWaitName(item);
  const detail = [late, due, number, item.say].filter(Boolean).join(" · ");
  const isCut = number !== undefined && title.length > ASKED_NAME;
  return {
    space,
    recordId,
    title: isCut ? `${title.slice(0, ASKED_NAME - 1).trimEnd()}…` : title,
    detail,
    ...(number === undefined ? {} : { number }),
  };
}

/** News of a record an open question is about goes on the question's row until read, and leaves the rest. */
export function avalonAskedNews(
  asked: AvalonOpenSpaceWaitsSummary["asked"],
  told: ReadonlyArray<AvalonBellItem>,
): Pick<AvalonOpenSpaceWaitsSummary, "asked"> & { readonly told: ReadonlyArray<AvalonBellItem> } {
  if (asked.size === 0) return { asked, told };
  const isOf = (item: AvalonBellItem, recordId: string) =>
    item.to?._tag === "record" && item.to.key === recordId;
  return {
    asked: new Map(
      [...asked].map(([waitingId, wait]) => {
        const said = told.find((item) => item.unread && isOf(item, wait.recordId))?.said;
        return [waitingId, said === undefined ? wait : { ...wait, say: said }];
      }),
    ),
    told: told.filter((item) => ![...asked.values()].some((wait) => isOf(item, wait.recordId))),
  };
}

/** This many alike are all shown; of more, only the first few until the reader asks for the rest. */
const ALIKE_SHOWN = 5;
const ALIKE_FIRST = 3;
export type AvalonSpaceWaitRow =
  | { readonly _tag: "wait"; readonly key: string; readonly item: AvalonEngineWaitItem }
  /** Many asking the same with no day of their own: one row until its reader opens it. */
  | {
      readonly _tag: "alike";
      readonly key: string;
      readonly title: string;
      readonly detail: string;
    }
  | {
      readonly _tag: "rest";
      readonly key: string;
      /** Null when the host sent only some of what waits in the Space, so how many isn't known. */
      readonly count: number | null;
      readonly spaceName: string;
    };
/**
 * What waits, in the order it came, with a long run asking the same thing folded after its first
 * few: ninety fees to collect must not hide the one customer who is waiting for an answer.
 */
export function avalonSpaceWaitRows(
  items: ReadonlyArray<AvalonEngineWaitItem>,
  open: ReadonlySet<string>,
  bySpace: Readonly<Record<string, number>>,
): ReadonlyArray<AvalonSpaceWaitRow> {
  const sent = new Map<string, number>();
  for (const { space } of items) sent.set(space, (sent.get(space) ?? 0) + 1);
  const isWhole = (space: string) => (bySpace[space] ?? 0) <= sent.get(space)!;
  // Those with a day of their own and those without fold apart, or one's rows hide the other's.
  const alike = (item: AvalonEngineWaitItem) =>
    `${item.space}:${item.kind}:${item.wait}${item.by === undefined ? ":undated" : ""}`;
  const counts = new Map<string, number>();
  for (const item of items) counts.set(alike(item), (counts.get(alike(item)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return items.flatMap((item): ReadonlyArray<AvalonSpaceWaitRow> => {
    const key = alike(item);
    const total = counts.get(key)!;
    const at = (seen.get(key) ?? 0) + 1;
    seen.set(key, at);
    const row = { _tag: "wait" as const, key: `${item.recordId}:${item.wait}`, item };
    if (open.has(key)) return [row];
    if (item.by === undefined && total > ALIKE_FIRST) {
      if (at > 1) return [];
      const count = isWhole(item.space) ? `${total} · ` : "";
      const title = item.say ?? item.kindLabel;
      return [{ _tag: "alike", key, title, detail: `${count}${item.spaceName}` }];
    }
    if (total <= ALIKE_SHOWN || at <= ALIKE_FIRST) return [row];
    return at === ALIKE_FIRST + 1
      ? [
          {
            _tag: "rest",
            key,
            count: isWhole(item.space) ? total - ALIKE_FIRST : null,
            spaceName: item.spaceName,
          },
        ]
      : [];
  });
}
