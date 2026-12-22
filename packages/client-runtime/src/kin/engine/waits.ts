import type { KinEngineWaitItem, KinOpenRead } from "@t3tools/contracts";
import { mSource } from "gt-i18n";

import { KIN_WAITING_TITLE } from "../kinInboxModel.ts";
import type { KinWaitingBannerView } from "../kinScreenState.ts";
import { kinSpaceDay } from "../kinSpace.ts";
import { kinEngineTime } from "./cells.ts";
import { KIN_ENGINE_COPY as COPY } from "./copy.ts";
import type { KinLookContext } from "./lookTypes.ts";

const EMPTY_ITEMS: ReadonlyArray<KinEngineWaitItem> = [];
const EMPTY_BY_SPACE: Readonly<Record<string, number>> = {};

export interface KinOpenSpaceWaitsSummary {
  readonly items: ReadonlyArray<KinEngineWaitItem>;
  readonly total: number;
  readonly bySpace: Readonly<Record<string, number>>;
}

export const EMPTY_SPACE_WAITS: KinOpenSpaceWaitsSummary = {
  items: EMPTY_ITEMS,
  total: 0,
  bySpace: EMPTY_BY_SPACE,
};

/** All waiting records from live Spaces in the open list, in server priority order. */
export function kinOpenSpaceWaits(
  read: KinOpenRead | null | undefined,
): ReadonlyArray<KinEngineWaitItem> {
  if (read == null) return EMPTY_ITEMS;
  const items = read.rows.flatMap((row) => (row.item._tag === "spaceWait" ? [row.item.wait] : []));
  return items.length === 0 ? EMPTY_ITEMS : items;
}

/** Total waiting records across live Spaces (uncapped when provided by the host). */
export function kinOpenSpaceWaitCount(read: KinOpenRead | null | undefined): number {
  if (read == null) return 0;
  return read.counts.spaceWaits ?? kinOpenSpaceWaits(read).length;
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
  const total = read.counts.spaceWaits ?? items.length;
  const bySpace = kinOpenSpaceCounts(read);
  if (items.length === 0 && total === 0) return EMPTY_SPACE_WAITS;
  return { items, total, bySpace };
}

/** Short, plain subtitle for one waiting Space record: Space name, status/due day, and hint. */
export function kinSpaceWaitDetail(item: KinEngineWaitItem, asked: KinLookContext): string {
  const context = { ...asked, locale: asked.locale ?? "en-GB" };
  const m = context.m ?? mSource;
  const due = (by: string) => {
    const time = kinEngineTime(by, context);
    if (item.dueToday) return time === null ? m(COPY.dueToday) : m(COPY.dueTodayAt(time));
    const day = kinSpaceDay(by.slice(0, 10), {
      now: context.now,
      locale: context.locale,
    });
    return m(COPY.due(time === null ? day : m(COPY.dayAt(day, time))));
  };
  return [
    item.spaceName,
    item.late ? m(COPY.late) : null,
    item.by === undefined ? null : due(item.by),
    item.say ?? null,
  ]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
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
