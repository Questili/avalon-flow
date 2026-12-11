import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";

import { AndroidTabBar } from "../../layout/workspace/AndroidWorkspaceNavigation";
import type { KinDockProps } from "./KinDock";
import { kinDockNativeTitles } from "./kinDockTitles";
import { useMessages } from "gt-react-native";

// The native bar draws Chats under the workspace's id for it, Files under Docs' old id; any id it
// doesn't know reads "Settings".
const nativeTab = (tab: KinDockTab) =>
  tab === "chats" ? "threads" : tab === "files" ? "docs" : tab;
const kinTab = (tab: string): KinDockTab =>
  tab === "threads" ? "chats" : tab === "docs" ? "files" : (tab as KinDockTab);

/** The workspace's bottom navigation bar, under the tab rather than over it. */
export function KinDock(props: KinDockProps) {
  const m = useMessages();
  return (
    <AndroidTabBar
      tabs={props.tabs.map(nativeTab)}
      selectedTab={nativeTab(props.selectedTab)}
      onSelect={(tab) => props.onSelect(kinTab(tab))}
      titles={kinDockNativeTitles(props.titles, m)}
    />
  );
}

/** The bar takes its own room, so a tab needs none under its last row. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
