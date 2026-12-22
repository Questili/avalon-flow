import { AVALON_DOCK_PLACES } from "@t3tools/client-runtime/avalon/avalonBar";
import type { AvalonSpaceIcon } from "@t3tools/contracts";
import { mSource, type M } from "gt-react-native";

import { avalonDockSymbol } from "../avalonBar";

/**
 * Installed bars know Chats and Files by their workspace IDs. Android draws the list icon only
 * for "list:" keys; a real list ID can't contain another colon, so these keys never collide.
 */
export function avalonDockNativeTab(tab: string) {
  if (tab === "chats") return "threads";
  if (tab === "files") return "docs";
  if (tab === "deals") return "list:builtin:deals";
  return tab.startsWith("space:") ? `list:${tab}` : tab;
}

export const avalonDockTabFromNative = <Tab extends string>(tabs: readonly Tab[], key: string) =>
  tabs.find((tab) => avalonDockNativeTab(tab) === key);

export { AVALON_DEALS_TAB, AVALON_PROSPECTS_NAME } from "@t3tools/client-runtime/avalon/avalonBar";

export const avalonDockNativeTitles = (
  titles: Readonly<Record<string, string>> | undefined,
  resolve: M = mSource,
): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Object.entries(AVALON_DOCK_PLACES).map(([tab, title]) => [
      avalonDockNativeTab(tab),
      resolve(title),
    ]),
    ...Object.entries(titles ?? {}).map(([tab, title]) => [avalonDockNativeTab(tab), title]),
  ]);

/** Each tab's SF Symbol for iOS's bar, which draws its own icon only for the places it knows. */
export const avalonDockNativeSymbols = (
  tabs: readonly string[],
  icons?: Readonly<Record<string, AvalonSpaceIcon>>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tabs.map((tab) => {
      const symbol = avalonDockSymbol(tab, icons);
      return [avalonDockNativeTab(tab), typeof symbol === "string" ? symbol : symbol.ios];
    }),
  );
