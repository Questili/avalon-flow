import { useAtomValue } from "@effect/atom-react";
import {
  avalonPlaceOf,
  avalonPlaceTabs,
  avalonSpacePlaces,
} from "@t3tools/client-runtime/avalon/engine/places";
import { avalonOpenSpaceCounts } from "@t3tools/client-runtime/avalon/engine/waits";
import { useGT } from "gt-react-native";

import type { AvalonTabChip } from "../components/AvalonTabChips";
import { useAvalonOpen } from "../state/useAvalonAttention";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { avalonEngineShownAtom } from "./useAvalonEngine";

export interface EngineAt {
  readonly space: string;
  readonly screen?: string | undefined;
}

/** What a page stands under: the bar's title when another Space holds it, and its tabs. */
export interface EnginePlaceBar {
  readonly title: string | undefined;
  readonly label: string;
  readonly tabs: ReadonlyArray<AvalonTabChip>;
}

/**
 * Where an address is among this person's Spaces. A holder's own address, for someone who can open
 * only a part of it, is that part. `tab` keeps a dock tab to its own place when a Space it showed
 * is taken out.
 */
export function useEnginePlace(
  target: AvalonWorkTarget,
  asked: EngineAt,
  onTab: (at: EngineAt) => void,
  tab?: string,
): {
  readonly at: EngineAt;
  readonly name: string | undefined;
  readonly bar: EnginePlaceBar | null;
} {
  const gt = useGT();
  const { spaces } = useAtomValue(avalonEngineShownAtom(target));
  const counts = avalonOpenSpaceCounts(useAvalonOpen(target));
  const places = avalonSpacePlaces(spaces);
  const found = avalonPlaceOf(places, asked.space);
  const place = tab === undefined || found?.space === tab ? found : avalonPlaceOf(places, tab);
  if (place === undefined) return { at: asked, name: undefined, bar: null };
  const card = place.spaces.find((one) => one.space === asked.space);
  const at = card === undefined ? { space: place.opens } : asked;
  const held = place.spaces.some((one) => one.inside !== undefined);
  return {
    at,
    name: held ? place.name : card?.name,
    bar: {
      title: held ? place.name : undefined,
      label: gt`Pages in ${{ space: place.name }}`,
      tabs: avalonPlaceTabs(place, at, counts).map((tab) => ({
        id: tab.id,
        label: tab.label ?? gt({ context: "tab, the first page of several" })`Overview`,
        selected: tab.current,
        count: tab.count,
        onPress: () => {
          if (!tab.current)
            onTab({
              space: tab.space,
              ...(tab.screen === undefined ? {} : { screen: tab.screen }),
            });
        },
      })),
    },
  };
}
