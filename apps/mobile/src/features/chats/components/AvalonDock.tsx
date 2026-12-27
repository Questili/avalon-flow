import type { AvalonPhoneDockIcons, AvalonPhoneDockTab } from "../avalonPhoneDock";

export interface AvalonDockProps<Tab extends string = AvalonPhoneDockTab> {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: Tab;
  readonly onSelect: (tab: Tab) => void;
  /** Holding the bar: where its tabs are put in order. */
  readonly onHold?: (() => void) | undefined;
  /** A short count on a tab: unread on Chats, what waits in a Space. */
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  /** Each Space's icon, keyed by tab. */
  readonly icons?: AvalonPhoneDockIcons;
  /** Display titles for Spaces, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
  /** Android tablet leading NavigationRail presentation. */
  readonly rail?: boolean;
  /** Called while an Android tablet NavigationRail widens over content. */
  readonly onOverlayChange?: (overlay: boolean) => void;
}

/** The Avalon home's dock; each platform draws the native bar its workspace uses. */
export function AvalonDock<Tab extends string = AvalonPhoneDockTab>(_props: AvalonDockProps<Tab>) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function avalonDockClearance(_bottomInset: number) {
  return 0;
}
