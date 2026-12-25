import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { mSource, msg, type M } from "gt-react-native";

import { avalonPhoneDockSymbol } from "../avalonBar";
import type { AvalonPhoneDockIcons } from "../avalonPhoneDock";

const PLACES = {
  start: AVALON_HOME.title,
  chats: msg("Chats"),
  files: msg("Files"),
  spaces: msg("Spaces"),
};

/** Installed bars know Chats and Files by their workspace IDs. */
export function avalonDockNativeTab(tab: string) {
  if (tab === "chats") return "threads";
  if (tab === "files") return "docs";
  return tab;
}

export const avalonDockTabFromNative = <Tab extends string>(tabs: readonly Tab[], key: string) =>
  tabs.find((tab) => avalonDockNativeTab(tab) === key);

export const avalonDockNativeTitles = (
  titles: Readonly<Record<string, string>> | undefined,
  resolve: M = mSource,
): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...Object.entries(PLACES).map(([tab, title]) => [avalonDockNativeTab(tab), resolve(title)]),
    ...Object.entries(titles ?? {}).map(([tab, title]) => [avalonDockNativeTab(tab), title]),
  ]);

/** Each tab's SF Symbol for iOS's bar, which draws its own icon only for the places it knows. */
export const avalonDockNativeSymbols = (
  tabs: readonly string[],
  icons?: AvalonPhoneDockIcons,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    tabs.map((tab) => {
      const symbol = avalonPhoneDockSymbol(tab, icons);
      return [avalonDockNativeTab(tab), typeof symbol === "string" ? symbol : symbol.ios];
    }),
  );
