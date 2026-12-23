import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";

import type { AvalonPhoneDockIcons, AvalonPhoneDockTab } from "../avalonPhoneDock";

export type AvalonAnyDockTab = AvalonPhoneDockTab | AvalonDockTab;

export interface AvalonDockProps<Tab extends string = AvalonAnyDockTab> {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: Tab;
  readonly onSelect: (tab: Tab) => void;
  /** A short count on a tab: unread on Chats, items waiting on you on Waiting. */
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  /** Each Space's icon, keyed by tab. */
  readonly icons?: AvalonPhoneDockIcons;
  /** Display titles for Spaces, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The Avalon home's dock; each platform draws the native bar its workspace uses. */
export function AvalonDock<Tab extends string = AvalonAnyDockTab>(_props: AvalonDockProps<Tab>) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function avalonDockClearance(_bottomInset: number) {
  return 0;
}
