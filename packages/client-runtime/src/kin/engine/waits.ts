import {
  formatKinWhen,
  type KinEngineWaitItem,
  type KinOpenItem,
  type KinOpenRead,
} from "@t3tools/contracts";

import { KIN_WAITING_TITLE } from "../kinInboxModel.ts";
import type { KinWaitingBannerView } from "../kinScreenState.ts";

const EMPTY_ITEMS: ReadonlyArray<KinEngineWaitItem> = [];
const EMPTY_BATCHES: ReadonlyArray<KinOpenBillBatch> = [];
const EMPTY_BY_SPACE: Readonly<Record<string, number>> = {};

export type KinOpenBillBatch = Extract<KinOpenItem, { readonly _tag: "billBatch" }>;

export interface KinOpenSpaceWaitsSummary {
  readonly items: ReadonlyArray<KinEngineWaitItem>;
  readonly total: number;
  readonly bySpace: Readonly<Record<string, number>>;
  /** Batches of scanned bills still to be decided on; in `total` too. */
  readonly batches: ReadonlyArray<KinOpenBillBatch>;
}

export const EMPTY_SPACE_WAITS: KinOpenSpaceWaitsSummary = {
  items: EMPTY_ITEMS,
  total: 0,
  bySpace: EMPTY_BY_SPACE,
  batches: EMPTY_BATCHES,
};

/** All waiting records from live Spaces in the open list, in server priority order. */
export function kinOpenSpaceWaits(
  read: KinOpenRead | null | undefined,
): ReadonlyArray<KinEngineWaitItem> {
  if (read == null) return EMPTY_ITEMS;
  const items = read.rows.flatMap((row) => (row.item._tag === "spaceWait" ? [row.item.wait] : []));
  return items.length === 0 ? EMPTY_ITEMS : items;
}

const kinOpenBillBatches = (read: KinOpenRead): ReadonlyArray<KinOpenBillBatch> => {
  const batches = read.rows.flatMap((row) => (row.item._tag === "billBatch" ? [row.item] : []));
  return batches.length === 0 ? EMPTY_BATCHES : batches;
};

/** Records across live Spaces and batches of scanned bills waiting on the viewer (uncapped). */
export function kinOpenSpaceWaitCount(read: KinOpenRead | null | undefined): number {
  if (read == null) return 0;
  return (
    (read.counts.spaceWaits ?? kinOpenSpaceWaits(read).length) + (read.counts.billBatches ?? 0)
  );
}

/** Per-Space count of records waiting on the viewer, for sidebar and dock badges. */
export function kinOpenSpaceCounts(
  read: KinOpenRead | null | undefined,
): Readonly<Record<string, number>> {
  if (read == null) return EMPTY_BY_SPACE;
  if (read.counts.spaces !== undefined) return read.counts.spaces;
  const items = kinOpenSpaceWaits(read);
  if (items.length === 0) return EMPTY_BY_SPACE;
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.space] = (counts[item.space] ?? 0) + 1;
  return counts;
}

export function kinOpenSpaceWaitsSummary(
  read: KinOpenRead | null | undefined,
): KinOpenSpaceWaitsSummary {
  if (read == null) return EMPTY_SPACE_WAITS;
  const items = kinOpenSpaceWaits(read);
  const total = kinOpenSpaceWaitCount(read);
  const batches = kinOpenBillBatches(read);
  const bySpace = kinOpenSpaceCounts(read);
  if (items.length === 0 && total === 0) return EMPTY_SPACE_WAITS;
  return { items, total, bySpace, batches };
}

const formatDay = (by: string, now: Date) => {
  const day = by.slice(0, 10);
  const parsed = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed)) return by;
  const style = Number(day.slice(0, 4)) === now.getFullYear() ? "date" : "dateYear";
  const text = formatKinWhen(parsed, style, { zone: "UTC" }).replace(/,/g, "");
  return by.length > 10 ? `${text} at ${by.slice(11, 16)}` : text;
};

/** One waiting record's line: when it was due, then where it is and why it waits. Late is said by the day. */
export function kinSpaceWaitParts(
  item: KinEngineWaitItem,
  now: Date,
): { readonly due: string | null; readonly rest: string } {
  const at = item.by !== undefined && item.by.length > 10 ? item.by.slice(11, 16) : null;
  const due =
    item.by === undefined
      ? null
      : item.dueToday
        ? at === null
          ? "Due today"
          : `Due today at ${at}`
        : item.late
          ? `Was due ${formatDay(item.by, now)}`
          : `Due ${formatDay(item.by, now)}`;
  return {
    due,
    rest: [item.of ?? "", item.spaceName, item.say ?? ""].filter((part) => part !== "").join(" · "),
  };
}

export function kinSpaceWaitDetail(item: KinEngineWaitItem, now: Date): string {
  const { due, rest } = kinSpaceWaitParts(item, now);
  return [due ?? "", rest].filter((part) => part !== "").join(" · ");
}

/** This many alike are all shown; of more, only the first few until the reader asks for the rest. */
const ALIKE_SHOWN = 5;
const ALIKE_FIRST = 3;
export type KinSpaceWaitRow =
  | { readonly _tag: "wait"; readonly key: string; readonly item: KinEngineWaitItem }
  | {
      readonly _tag: "rest";
      readonly key: string;
      readonly count: number;
      readonly spaceName: string;
    };
/**
 * What waits, in the order it came, with a long run asking the same thing folded after its first
 * few: ninety fees to collect must not hide the one customer who is waiting for an answer.
 */
export function kinSpaceWaitRows(
  items: ReadonlyArray<KinEngineWaitItem>,
  open: ReadonlySet<string>,
): ReadonlyArray<KinSpaceWaitRow> {
  const alike = (item: KinEngineWaitItem) => `${item.space}:${item.kind}:${item.wait}`;
  const counts = new Map<string, number>();
  for (const item of items) counts.set(alike(item), (counts.get(alike(item)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return items.flatMap((item): ReadonlyArray<KinSpaceWaitRow> => {
    const key = alike(item);
    const total = counts.get(key)!;
    const at = (seen.get(key) ?? 0) + 1;
    seen.set(key, at);
    const row = { _tag: "wait" as const, key: `${item.recordId}:${item.wait}`, item };
    if (total <= ALIKE_SHOWN || open.has(key) || at <= ALIKE_FIRST) return [row];
    return at === ALIKE_FIRST + 1
      ? [{ _tag: "rest", key, count: total - ALIKE_FIRST, spaceName: item.spaceName }]
      : [];
  });
}

/** Folds live Space waits into the Chats-home Waiting on you banner count and summary. */
export function kinWaitingBannerWithSpaces(
  banner: KinWaitingBannerView | null,
  spaceWaits: number,
): KinWaitingBannerView | null {
  if (spaceWaits <= 0) return banner;
  const part = `${spaceWaits} in Spaces`;
  if (banner === null)
    return {
      count: spaceWaits,
      summary: part,
      accessibilityLabel: `${KIN_WAITING_TITLE}, ${part}`,
    };
  return {
    count: banner.count + spaceWaits,
    summary: banner.summary === "" ? part : `${banner.summary} · ${part}`,
    accessibilityLabel: `${banner.accessibilityLabel}. ${part}`,
  };
}
