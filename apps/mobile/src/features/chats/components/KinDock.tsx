import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinSpaceIcon } from "@t3tools/contracts";

export interface KinDockProps {
  readonly tabs: ReadonlyArray<KinDockTab>;
  readonly selectedTab: KinDockTab;
  readonly onSelect: (tab: KinDockTab) => void;
  /** A short count on a tab: unread on Chats, what needs you on Tasks and on each Space. */
  readonly badges?: Partial<Readonly<Record<KinDockTab, string>>>;
  /** Each Space's chosen icon, keyed by tab (`kinDockIcons`); a Space without one shows its default. */
  readonly icons?: Readonly<Record<string, KinSpaceIcon>>;
  /** Company names for spaces, lists and renamed places, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The Kin home's dock; each platform draws the native bar its workspace uses. */
export function KinDock(_props: KinDockProps) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
