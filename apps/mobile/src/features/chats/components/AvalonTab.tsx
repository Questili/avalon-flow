import { createContext, use } from "react";

import type { AppBarSearch } from "../../../components/ui/AppBar.types";

/** Set around a page drawn as a tab of the Avalon home: it has no Back, and a dock floats over its foot. */
export const AvalonTabContext = createContext<{
  readonly bottomClearance: number;
  readonly holdDraft?: (held: boolean) => void;
} | null>(null);

/** The room under a page's last row: past the floating dock, the same on every tab. */
export const avalonTabFoot = (bottomClearance: number) => 32 + bottomClearance;

/** A floating dock already includes the safe area and the gap above the bar. */
export const avalonOverlayBottom = (
  tab: { readonly bottomClearance: number } | null,
  inset: number,
) => (tab !== null && tab.bottomClearance > 0 ? tab.bottomClearance : inset + 12);

export function useAvalonTab() {
  return use(AvalonTabContext);
}

/** A list's bar as a tab: no Back, and the same search as on a pushed page. */
export function avalonTabBar(
  tab: { readonly bottomClearance: number } | null,
  bar: { readonly onBack: () => void; readonly search: AppBarSearch },
): { readonly onBack?: () => void; readonly search: AppBarSearch } {
  return tab === null
    ? bar
    : { search: { ...bar.search, compactToolbar: false, placement: "top" } };
}
