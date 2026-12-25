import { useState } from "react";

import { avalonListHolds, avalonPageTabs, avalonTabActs } from "./spaceLook.ts";
import type {
  AvalonActionsLook,
  AvalonBarsLook,
  AvalonListLook,
  AvalonPageLook,
  AvalonTabsLook,
} from "./lookTypes.ts";

/** A record just added here. `at` tells one from the next. */
export interface AvalonLanded {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
  /** The change that added it: a page that has seen no such change yet doesn't count it. */
  readonly seq: number;
}

type Counts = Readonly<Record<string, number>>;

/**
 * Which of a place's lists shows a record just added: the open one when it holds it, else the first
 * that does. Lists not opened yet come with only their count, so one that grew since `before` holds it.
 */
export function avalonLandedList(
  lists: ReadonlyArray<AvalonListLook>,
  open: AvalonListLook,
  landed: Pick<AvalonLanded, "id" | "kind">,
  before: Counts,
): AvalonListLook | undefined {
  const fits = [open, ...lists].filter((one) => one.block.kind === landed.kind);
  return (
    fits.find(
      (one) =>
        one.rows.some((row) => row.id === landed.id) || one.count > (before[one.id] ?? one.count),
    ) ?? fits[0]
  );
}

export interface AvalonPageTabsState {
  /** The list or chart picked in each place that several share, by the place. */
  readonly picked: Readonly<Record<string, string>>;
  readonly shown: (tabs: AvalonTabsLook) => AvalonListLook;
  /** The chart open there instead, when the reader picked one. */
  readonly chart: (tabs: AvalonTabsLook) => AvalonBarsLook | undefined;
  readonly pick: (place: string, list: string) => void;
  /** What the page can do, led by what the open tab adds. */
  readonly can: AvalonActionsLook;
}

/**
 * Which list is open where several share a place. An empty first one gives way to one that holds
 * something, once: a tab changes under the reader only to show what they just added.
 */
export function useAvalonPageTabs(
  look: AvalonPageLook,
  /** The newest change the page has seen. */
  seq: number,
  landed: AvalonLanded | null,
  /** Its lists stand under each other, so none shares its place (`avalonStack`). */
  stacked = false,
): AvalonPageTabsState {
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const [seen, setSeen] = useState(landed?.at);
  const places = stacked ? [] : avalonPageTabs(look).filter((one) => one._tag === "tabs");
  const listOf = ({ id, lists, open }: AvalonTabsLook) =>
    lists.find((one) => one.id === picked[id]) ?? lists.find((one) => one.id === open) ?? lists[0]!;
  // One whose read was stopped has no count, so it hasn't grown once it does answer.
  const counts: Readonly<Record<string, Counts>> = Object.fromEntries(
    places.map(({ id, lists }) => [
      id,
      Object.fromEntries(
        lists.flatMap((one) => (one.block.stopped === undefined ? [[one.id, one.count]] : [])),
      ),
    ]),
  );
  const [read, setRead] = useState({ seq, counts, before: counts });
  const { before } = read.seq === seq ? read : { before: read.counts };
  if (read.seq !== seq) setRead({ seq, counts, before });
  const isNew = landed !== null && landed.at !== seen && seq >= landed.seq;
  const turned = places.flatMap((tabs): ReadonlyArray<readonly [string, string]> => {
    const at = listOf(tabs);
    if (isNew) {
      const holds = avalonLandedList(tabs.lists, at, landed, before[tabs.id] ?? {});
      return holds === undefined ? [] : [[tabs.id, holds.id]];
    }
    const holds = [at, ...tabs.lists].find(avalonListHolds);
    return picked[tabs.id] !== undefined || holds === undefined ? [] : [[tabs.id, holds.id]];
  });
  if (isNew || (landed === null && seen !== undefined)) setSeen(landed?.at);
  if (turned.some(([place, list]) => picked[place] !== list))
    setPicked({ ...picked, ...Object.fromEntries(turned) });
  const [first] = places;
  return {
    picked,
    shown: listOf,
    chart: ({ id, charts }) => charts.find((one) => one.id === picked[id]),
    pick: (place, list) => setPicked((held) => ({ ...held, [place]: list })),
    can: first === undefined ? look.can : avalonTabActs(look.can, listOf(first)),
  };
}
