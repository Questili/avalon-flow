import { AVALON_ENGINE_SEARCH_MAX } from "@t3tools/client-runtime/avalon/engine/search";
import { makeAvalonEngineSearchHooks } from "@t3tools/client-runtime/avalon/engine/searchHooks";
import { useGT } from "gt-react-native";

import type { AppBarSearch } from "../../../components/ui/AppBar.types";
import { avalonHookApp } from "../state/avalonHookApp";

export const { useAvalonEngineSearch, useAvalonSpaceSearch } =
  makeAvalonEngineSearchHooks(avalonHookApp);

/** Words typed over a page, and where they go. */
export interface EngineSearchWords {
  readonly value: string;
  readonly onChange: (text: string) => void;
}

/**
 * A Space's search, in its bar. The page has it while it is still loading too: iOS leaves the field
 * blank on a bar that opened without one. What is typed then is kept for the page (`EngineWaiting`).
 */
export function useEngineSearch(
  name: string,
  value: string,
  onChangeText: (text: string) => void,
): AppBarSearch {
  const gt = useGT();
  return {
    value,
    onChangeText: (text) => onChangeText(text.slice(0, AVALON_ENGINE_SEARCH_MAX)),
    placement: "top",
    compactToolbar: false,
    placeholder: gt`Search ${{ space: name }}`,
    closeAccessibilityLabel: gt`Close search`,
    clearAccessibilityLabel: gt`Clear`,
  };
}
