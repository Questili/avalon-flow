import {
  formatAvalonWhen,
  type AvalonEngineWaitItem,
  type AvalonOpenItem,
  type AvalonOpenRead,
} from "@t3tools/contracts";

import { AVALON_WAITING_TITLE } from "../avalonInboxModel.ts";
import type { AvalonWaitingBannerView } from "../avalonScreenState.ts";

const EMPTY_ITEMS: ReadonlyArray<AvalonEngineWaitItem> = [];
const EMPTY_BATCHES: ReadonlyArray<AvalonOpenBillBatch> = [];
const EMPTY_BY_SPACE: Readonly<Record<string, number>> = {};

export type AvalonOpenBillBatch = Extract<AvalonOpenItem, { readonly _tag: "billBatch" }>;

export interface AvalonOpenSpaceWaitsSummary {
  readonly items: ReadonlyArray<AvalonEngineWaitItem>;
  readonly total: number;
  readonly bySpace: Readonly<Record<string, number>>;
  /** Batches of scanned bills still to be decided on; in `total` too. */
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
}

export const EMPTY_SPACE_WAITS: AvalonOpenSpaceWaitsSummary = {
  items: EMPTY_ITEMS,
  total: 0,
  bySpace: EMPTY_BY_SPACE,
  batches: EMPTY_BATCHES,
};

/** All waiting records from live Spaces in the open list, in server priority order. */
export function avalonOpenSpaceWaits(
  read: AvalonOpenRead | null | undefined,
): ReadonlyArray<AvalonEngineWaitItem> {
  if (read == null) return EMPTY_ITEMS;
  const items = read.rows.flatMap((row) => (row.item._tag === "spaceWait" ? [row.item.wait] : []));
  return items.length === 0 ? EMPTY_ITEMS : items;
}

const avalonOpenBillBatches = (read: AvalonOpenRead): ReadonlyArray<AvalonOpenBillBatch> => {
  const batches = read.rows.flatMap((row) => (row.item._tag === "billBatch" ? [row.item] : []));
  return batches.length === 0 ? EMPTY_BATCHES : batches;
};

/** Records across live Spaces and batches of scanned bills waiting on the viewer (uncapped). */
export function avalonOpenSpaceWaitCount(read: AvalonOpenRead | null | undefined): number {
  if (read == null) return 0;
  return (
    (read.counts.spaceWaits ?? avalonOpenSpaceWaits(read).length) + (read.counts.billBatches ?? 0)
  );
}

/** Per-Space count of records waiting on the viewer, for sidebar and dock badges. */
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

export function avalonOpenSpaceWaitsSummary(
  read: AvalonOpenRead | null | undefined,
): AvalonOpenSpaceWaitsSummary {
  if (read == null) return EMPTY_SPACE_WAITS;
  const items = avalonOpenSpaceWaits(read);
  const total = avalonOpenSpaceWaitCount(read);
  const batches = avalonOpenBillBatches(read);
  const bySpace = avalonOpenSpaceCounts(read);
  if (items.length === 0 && total === 0) return EMPTY_SPACE_WAITS;
  return { items, total, bySpace, batches };
}

const formatDay = (by: string, now: Date) => {
  const day = by.slice(0, 10);
  const parsed = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed)) return by;
  const style = Number(day.slice(0, 4)) === now.getFullYear() ? "date" : "dateYear";
  const text = formatAvalonWhen(parsed, style, { zone: "UTC" }).replace(/,/g, "");
  return by.length > 10 ? `${text} at ${by.slice(11, 16)}` : text;
};

/** One waiting record's line: when it was due, then where it is and why it waits. Late is said by the day. */
export function avalonSpaceWaitParts(
  item: AvalonEngineWaitItem,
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

export function avalonSpaceWaitDetail(item: AvalonEngineWaitItem, now: Date): string {
  const { due, rest } = avalonSpaceWaitParts(item, now);
  return [due ?? "", rest].filter((part) => part !== "").join(" · ");
}

/** Folds live Space waits into the Chats-home Waiting on you banner count and summary. */
export function avalonWaitingBannerWithSpaces(
  banner: AvalonWaitingBannerView | null,
  spaceWaits: number,
): AvalonWaitingBannerView | null {
  if (spaceWaits <= 0) return banner;
  const part = `${spaceWaits} in Spaces`;
  if (banner === null)
    return {
      count: spaceWaits,
      summary: part,
      accessibilityLabel: `${AVALON_WAITING_TITLE}, ${part}`,
    };
  return {
    count: banner.count + spaceWaits,
    summary: banner.summary === "" ? part : `${banner.summary} · ${part}`,
    accessibilityLabel: `${banner.accessibilityLabel}. ${part}`,
  };
}
