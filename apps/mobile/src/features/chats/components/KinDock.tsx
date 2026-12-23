import type { KinPhoneDockIcons, KinPhoneDockTab } from "../kinPhoneDock";

export interface KinDockProps<Tab extends string = KinPhoneDockTab> {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: Tab;
  readonly onSelect: (tab: Tab) => void;
  /** A short count on a tab: unread on Chats, how many need you on Home. Empty is a dot. */
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  /** Each Space's icon, keyed by tab. */
  readonly icons?: KinPhoneDockIcons;
  /** Display titles for Spaces, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The Kin home's dock; each platform draws the native bar its workspace uses. */
export function KinDock<Tab extends string = KinPhoneDockTab>(_props: KinDockProps<Tab>) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
