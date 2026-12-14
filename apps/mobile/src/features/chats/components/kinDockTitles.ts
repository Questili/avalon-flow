import { KIN_DOCK_PLACES } from "@t3tools/client-runtime/kin/kinBar";
import { mFallback, type M } from "gt-react-native";

/**
 * Installed bars know Chats and Files by their workspace IDs. Android draws the list icon only
 * for "list:" keys; a real list ID can't contain another colon, so these keys never collide.
 */
export function kinDockNativeTab(tab: string) {
  if (tab === "chats") return "threads";
  if (tab === "files") return "docs";
  if (tab === "deals") return "list:builtin:deals";
  return tab.startsWith("space:") ? `list:${tab}` : tab;
}

export const kinDockTabFromNative = <Tab extends string>(tabs: readonly Tab[], key: string) =>
  tabs.find((tab) => kinDockNativeTab(tab) === key);

export { KIN_DEALS_TAB, KIN_PROSPECTS_NAME } from "@t3tools/client-runtime/kin/kinBar";

export const kinDockNativeTitles = (
  titles: Readonly<Record<string, string>> | undefined,
  resolve: M = mFallback,
): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Object.entries(KIN_DOCK_PLACES).map(([tab, title]) => [
      kinDockNativeTab(tab),
      resolve(title),
    ]),
    ...Object.entries(titles ?? {}).map(([tab, title]) => [kinDockNativeTab(tab), title]),
  ]);
