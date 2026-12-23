import { mSource, type M } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import {
  avalonDockNativeSymbols,
  avalonDockNativeTab,
  avalonDockNativeTitles,
  avalonDockTabFromNative,
} from "./avalonDockTitles";

// Stands in for the language on screen: every title that reaches it comes back marked.
const shown = ((message, values) => `«${mSource(message, values)}»`) as M;

it("names Chats, Files and Waiting in the language on screen, so the native bar never falls back to English", () => {
  expect(avalonDockNativeTitles(undefined, shown)).toEqual({
    threads: "«Chats»",
    docs: "«Files»",
    waiting: "«Waiting»",
  });
});

it("names an SF Symbol for every pinned place, so iOS's native bar draws Waiting and Spaces itself", () => {
  expect(
    avalonDockNativeSymbols(["chats", "files", "waiting", "engine:clinic", "engine:orders"], {
      "engine:clinic": "medical",
    }),
  ).toEqual({
    threads: "text.bubble",
    docs: "folder",
    waiting: "exclamationmark.shield",
    "engine:clinic": "stethoscope",
    "engine:orders": "square.grid.2x2",
  });
});

it("round-trips Waiting and engine Space tabs with their display names", () => {
  const tabs = ["chats", "files", "waiting", "engine:clinic", "engine:stock"] as const;
  const titles = avalonDockNativeTitles(
    { "engine:clinic": "Clinic", "engine:stock": "Stock" },
    shown,
  );
  const native = tabs.map(avalonDockNativeTab);
  expect(native).toEqual(["threads", "docs", "waiting", "engine:clinic", "engine:stock"]);
  expect(native.map((key) => titles[key])).toEqual([
    "«Chats»",
    "«Files»",
    "«Waiting»",
    "Clinic",
    "Stock",
  ]);
  expect(native.map((key) => avalonDockTabFromNative(tabs, key))).toEqual(tabs);
  expect(avalonDockTabFromNative(tabs, "engine:removed")).toBeUndefined();
});
