import { mSource, type M } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import {
  kinDockNativeSymbols,
  kinDockNativeTab,
  kinDockNativeTitles,
  kinDockTabFromNative,
} from "./kinDockTitles";

// Stands in for the language on screen: every title that reaches it comes back marked.
const shown = ((message, values) => `«${mSource(message, values)}»`) as M;

describe("kinDockNativeTitles", () => {
  it("names every place of the dock in the language on screen, so the native bar never falls back to English", () => {
    expect(kinDockNativeTitles(undefined, shown)).toEqual({
      threads: "«Chats»",
      tasks: "«Tasks»",
      money: "«Money»",
      clients: "«Clients»",
      docs: "«Files»",
      waiting: "«Waiting»",
      "list:builtin:deals": "«Deals»",
    });
  });

  it("keeps the company's own names over the built-in ones", () => {
    const titles = kinDockNativeTitles({ clients: "Patients", "list:L-1": "Leads" }, shown);
    expect(titles.clients).toBe("Patients");
    expect(titles["list:L-1"]).toBe("Leads");
    expect(titles.tasks).toBe("«Tasks»");
  });
});

it("round-trips Deals and same-named spaces and lists without selecting a removed tab", () => {
  const tabs = ["chats", "files", "deals", "space:deals", "list:deals"] as const;
  const titles = kinDockNativeTitles({ "space:deals": "Sales", "list:deals": "Offers" }, shown);
  const native = tabs.map(kinDockNativeTab);
  expect(native).toEqual([
    "threads",
    "docs",
    "list:builtin:deals",
    "list:space:deals",
    "list:deals",
  ]);
  expect(native.map((key) => titles[key])).toEqual([
    "«Chats»",
    "«Files»",
    "«Deals»",
    "Sales",
    "Offers",
  ]);
  expect(native.map((key) => kinDockTabFromNative(tabs, key))).toEqual(tabs);
  expect(kinDockTabFromNative(tabs, "list:space:removed")).toBeUndefined();
});

it("names an SF Symbol for every pinned place, so iOS's native bar draws Waiting and Spaces itself", () => {
  expect(
    kinDockNativeSymbols(
      ["chats", "files", "waiting", "engine:clinic", "engine:orders"],
      undefined,
    ),
  ).toEqual({
    threads: "text.bubble",
    docs: "folder",
    waiting: "exclamationmark.shield",
    "engine:clinic": "square.grid.2x2",
    "engine:orders": "square.grid.2x2",
  });
  expect(
    kinDockNativeSymbols(
      ["chats", "tasks", "space:proof-studio", "space:plain-desk", "deals", "list:L-1", "files"],
      { "space:proof-studio": "stamp" },
    ),
  ).toEqual({
    threads: "text.bubble",
    tasks: "checkmark.circle",
    "list:space:proof-studio": "checkmark.seal",
    "list:space:plain-desk": "square.grid.2x2",
    "list:builtin:deals": "target",
    "list:L-1": "list.bullet",
    docs: "folder",
  });
});

it("round-trips Waiting and engine Space tabs with their display names", () => {
  const tabs = ["chats", "files", "waiting", "engine:clinic", "engine:stock"] as const;
  const titles = kinDockNativeTitles({ "engine:clinic": "Clinic", "engine:stock": "Stock" }, shown);
  const native = tabs.map(kinDockNativeTab);
  expect(native).toEqual(["threads", "docs", "waiting", "engine:clinic", "engine:stock"]);
  expect(native.map((key) => titles[key])).toEqual([
    "«Chats»",
    "«Files»",
    "«Waiting»",
    "Clinic",
    "Stock",
  ]);
  expect(native.map((key) => kinDockTabFromNative(tabs, key))).toEqual(tabs);
});
