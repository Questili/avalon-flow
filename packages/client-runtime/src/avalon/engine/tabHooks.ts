import { useState } from "react";

import { avalonListHolds, avalonPageTabs, avalonTabActs } from "./spaceLook.ts";
import type {
  AvalonActionsLook,
  AvalonListLook,
  AvalonPageLook,
  AvalonTabsLook,
} from "./lookTypes.ts";

/** A record just added here. `at` tells one from the next. */
export interface AvalonLanded {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
}

export interface AvalonPageTabsState {
  /** The list picked in each place that several share, by the place. */
  readonly picked: Readonly<Record<string, string>>;
  readonly shown: (tabs: AvalonTabsLook) => AvalonListLook;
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
  landed: AvalonLanded | null,
): AvalonPageTabsState {
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const [seen, setSeen] = useState(landed?.at);
  const places = avalonPageTabs(look).filter((one) => one._tag === "tabs");
  const listOf = ({ id, lists, open }: AvalonTabsLook) =>
    lists.find((one) => one.id === picked[id]) ?? lists.find((one) => one.id === open) ?? lists[0]!;
  const isNew = landed !== null && landed.at !== seen;
  const turned = places.flatMap((tabs): ReadonlyArray<readonly [string, string]> => {
    const at = listOf(tabs);
    if (isNew) {
      const holds = [at, ...tabs.lists].find((one) => one.block.kind === landed.kind);
      return holds === undefined ? [] : [[tabs.id, holds.id]];
    }
    const holds = [at, ...tabs.lists].find(avalonListHolds);
    return picked[tabs.id] !== undefined || holds === undefined ? [] : [[tabs.id, holds.id]];
  });
  if (landed?.at !== seen) setSeen(landed?.at);
  if (turned.some(([place, list]) => picked[place] !== list))
    setPicked({ ...picked, ...Object.fromEntries(turned) });
  const [first] = places;
  return {
    picked,
    shown: listOf,
    pick: (place, list) => setPicked((held) => ({ ...held, [place]: list })),
    can: first === undefined ? look.can : avalonTabActs(look.can, listOf(first)),
  };
}
