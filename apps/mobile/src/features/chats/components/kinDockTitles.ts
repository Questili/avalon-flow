import { KIN_HOME } from "@t3tools/client-runtime/kin/kinHome";
import { mSource, msg, type M } from "gt-react-native";

import { kinPhoneDockSymbol } from "../kinBar";
import type { KinPhoneDockIcons } from "../kinPhoneDock";

const PLACES = { chats: msg("Chats"), files: msg("Files"), waiting: KIN_HOME.title };

/** Installed bars know Chats and Files by their workspace IDs. */
export function kinDockNativeTab(tab: string) {
  if (tab === "chats") return "threads";
  if (tab === "files") return "docs";
  return tab;
}

export const kinDockTabFromNative = <Tab extends string>(tabs: readonly Tab[], key: string) =>
  tabs.find((tab) => kinDockNativeTab(tab) === key);

export const kinDockNativeTitles = (
  titles: Readonly<Record<string, string>> | undefined,
  resolve: M = mSource,
): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Object.entries(PLACES).map(([tab, title]) => [kinDockNativeTab(tab), resolve(title)]),
    ...Object.entries(titles ?? {}).map(([tab, title]) => [kinDockNativeTab(tab), title]),
  ]);

/** Each tab's SF Symbol for iOS's bar, which draws its own icon only for the places it knows. */
export const kinDockNativeSymbols = (
  tabs: readonly string[],
  icons?: KinPhoneDockIcons,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tabs.map((tab) => {
      const symbol = kinPhoneDockSymbol(tab, icons);
      return [kinDockNativeTab(tab), typeof symbol === "string" ? symbol : symbol.ios];
    }),
  );
