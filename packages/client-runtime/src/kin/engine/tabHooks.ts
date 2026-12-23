import { useState } from "react";

import { kinPageTabs, kinTabActs } from "./spaceLook.ts";
import type { KinActionsLook, KinListLook, KinPageLook, KinTabsLook } from "./lookTypes.ts";

/** A record just added here. `at` tells one from the next. */
export interface KinLanded {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
}

export interface KinPageTabsState {
  /** The list picked in each place that several share, by the place. */
  readonly picked: Readonly<Record<string, string>>;
  readonly shown: (tabs: KinTabsLook) => KinListLook;
  readonly pick: (place: string, list: string) => void;
  /** What the page can do, led by what the open tab adds. */
  readonly can: KinActionsLook;
}

/**
 * Which list is open where several share a place. An empty first one gives way to one that holds
 * something, once: a tab changes under the reader only to show what they just added.
 */
export function useKinPageTabs(look: KinPageLook, landed: KinLanded | null): KinPageTabsState {
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  const [seen, setSeen] = useState(landed?.at);
  const places = kinPageTabs(look).filter((one) => one._tag === "tabs");
  const listOf = ({ id, lists, open }: KinTabsLook) =>
    lists.find((one) => one.id === picked[id]) ?? lists.find((one) => one.id === open) ?? lists[0]!;
  const isNew = landed !== null && landed.at !== seen;
  const turned = places.flatMap((tabs): ReadonlyArray<readonly [string, string]> => {
    const at = listOf(tabs);
    if (isNew) {
      const holds = [at, ...tabs.lists].find((one) => one.block.kind === landed.kind);
      return holds === undefined ? [] : [[tabs.id, holds.id]];
    }
    const holds = [at, ...tabs.lists].find((one) => one.count > 0);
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
    can: first === undefined ? look.can : kinTabActs(look.can, listOf(first)),
  };
}
