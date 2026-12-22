import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonSpaceIcon } from "@t3tools/contracts";

export interface AvalonDockProps {
  readonly tabs: ReadonlyArray<AvalonDockTab>;
  readonly selectedTab: AvalonDockTab;
  readonly onSelect: (tab: AvalonDockTab) => void;
  /** A short count on a tab: unread on Chats, what needs you on Tasks and on each Space. */
  readonly badges?: Partial<Readonly<Record<AvalonDockTab, string>>>;
  /** Each Space's chosen icon, keyed by tab (`avalonDockIcons`); a Space without one shows its default. */
  readonly icons?: Readonly<Record<string, AvalonSpaceIcon>>;
  /** Company names for spaces, lists and renamed places, keyed by tab. */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The Avalon home's dock; each platform draws the native bar its workspace uses. */
export function AvalonDock(_props: AvalonDockProps) {
  return null;
}

/** Room a tab leaves under its last row for the dock. */
export function avalonDockClearance(_bottomInset: number) {
  return 0;
}
