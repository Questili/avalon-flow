import { KIN_DOCK_PLACES } from "@t3tools/client-runtime/kin/kinBar";
import type { KinSpaceIcon } from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-react-native";

import { kinDockSymbol } from "../kinBar";

const KIN_WAITING_TAB = msg("Waiting");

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
  resolve: M = mSource,
): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Object.entries(KIN_DOCK_PLACES).map(([tab, title]) => [
      kinDockNativeTab(tab),
      resolve(title),
    ]),
    ["waiting", resolve(KIN_WAITING_TAB)],
    ...Object.entries(titles ?? {}).map(([tab, title]) => [kinDockNativeTab(tab), title]),
  ]);

/** Each tab's SF Symbol for iOS's bar, which draws its own icon only for the places it knows. */
export const kinDockNativeSymbols = (
  tabs: readonly string[],
  icons?: Readonly<Record<string, KinSpaceIcon>>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tabs.map((tab) => {
      const symbol = kinDockSymbol(tab, icons);
      return [kinDockNativeTab(tab), typeof symbol === "string" ? symbol : symbol.ios];
    }),
  );
