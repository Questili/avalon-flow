import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";

import type { KinPhoneDockIcons, KinPhoneDockTab } from "../kinPhoneDock";

export type KinAnyDockTab = KinPhoneDockTab | KinDockTab;

export interface KinDockProps<Tab extends string = KinAnyDockTab> {
  readonly tabs: ReadonlyArray<Tab>;
  readonly selectedTab: Tab;
  readonly onSelect: (tab: Tab) => void;
  /** A short count on a tab: unread on Chats, items waiting on you on Waiting. */
  readonly badges?: Partial<Readonly<Record<Tab, string>>>;
  /** Each Space's icon, keyed by tab. */
  readonly icons?: KinPhoneDockIcons;
  /** Display titles for Spaces, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The Kin home's dock; each platform draws the native bar its workspace uses. */
export function KinDock<Tab extends string = KinAnyDockTab>(_props: KinDockProps<Tab>) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
