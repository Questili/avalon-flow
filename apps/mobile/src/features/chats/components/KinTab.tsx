import { createContext, use } from "react";

import type { AppBarAction, AppBarSearch } from "../../../components/ui/AppBar.types";

/**
 * Set around a page drawn as a tab of the Kin home: it has no Back, a dock floats over its foot,
 * and its bar carries Settings, except a Space's, which leaves it to Chats.
 */
export const KinTabContext = createContext<{
  readonly bottomClearance: number;
  /** A Space's tab leaves Settings to Chats. */
  readonly settings?: AppBarAction;
  readonly holdDraft?: (held: boolean) => void;
} | null>(null);

/** The room under a page's last row: past the floating dock, the same on every tab. */
export const kinTabFoot = (bottomClearance: number) => 32 + bottomClearance;

export function useKinTab() {
  return use(KinTabContext);
}

/** A tab's bar actions end with Settings, so it is in the same place on every tab. */
export function kinTabActions(
  tab: { readonly settings?: AppBarAction } | null,
  actions: ReadonlyArray<AppBarAction>,
): ReadonlyArray<AppBarAction> {
  return tab?.settings === undefined ? actions : [...actions, tab.settings];
}

/** A list's bar as a tab: no Back, and the same search as on a pushed page. */
export function kinTabBar(
  tab: { readonly bottomClearance: number } | null,
  bar: { readonly onBack: () => void; readonly search: AppBarSearch },
): { readonly onBack?: () => void; readonly search: AppBarSearch } {
  return tab === null
    ? bar
    : { search: { ...bar.search, compactToolbar: false, placement: "top" } };
}
