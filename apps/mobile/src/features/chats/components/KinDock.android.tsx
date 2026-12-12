import { AndroidTabBar } from "../../layout/workspace/AndroidWorkspaceNavigation";
import type { KinDockProps } from "./KinDock";
import { kinDockNativeTab, kinDockNativeTitles, kinDockTabFromNative } from "./kinDockTitles";
import { useMessages } from "gt-react-native";

/** The workspace's bottom navigation bar, under the tab rather than over it. */
export function KinDock(props: KinDockProps) {
  const m = useMessages();
  return (
    <AndroidTabBar
      tabs={props.tabs.map(kinDockNativeTab)}
      selectedTab={kinDockNativeTab(props.selectedTab)}
      onSelect={(key) => {
        const tab = kinDockTabFromNative(props.tabs, key);
        if (tab !== undefined) props.onSelect(tab);
      }}
      titles={kinDockNativeTitles(props.titles, m)}
    />
  );
}

/** The bar takes its own room, so a tab needs none under its last row. */
export function kinDockClearance(_bottomInset: number) {
  return 0;
}
