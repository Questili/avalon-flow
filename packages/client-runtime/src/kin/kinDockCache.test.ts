import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  buildKinCachedDock,
  KinCachedDockStoredSchema,
  kinCachedDockKey,
  normalizeKinCachedDock,
  resolveKinColdOpenDock,
} from "./kinDockCache.ts";

describe("kinDockCache", () => {
  const decode = Schema.decodeUnknownSync(KinCachedDockStoredSchema);

  it("decodes legacy built-in arrays and migrates docs to files", () => {
    const stored = decode(["chats", "tasks", "docs"]);
    expect(normalizeKinCachedDock(stored)).toEqual({
      tabs: ["chats", "tasks", "files"],
      titles: {},
      icons: {},
    });
  });

  it("persists and resolves custom space tabs with titles and icons across cold open", () => {
    const livePayload = buildKinCachedDock({
      tabs: ["chats", "tasks", "space:inventory", "clients", "files"],
      titles: {
        chats: "Chats",
        tasks: "Tasks",
        "space:inventory": "Inventory",
        clients: "Clients",
        files: "Files",
      },
      icons: {
        "space:inventory": "package",
      },
    });
    const decoded = decode(livePayload);
    const cached = normalizeKinCachedDock(decoded);
    expect(cached).toEqual({
      tabs: ["chats", "tasks", "space:inventory", "clients", "files"],
      titles: {
        chats: "Chats",
        tasks: "Tasks",
        "space:inventory": "Inventory",
        clients: "Clients",
        files: "Files",
      },
      icons: {
        "space:inventory": "package",
      },
    });

    const coldOpen = resolveKinColdOpenDock({ liveTabs: null, cached });
    expect(coldOpen).toEqual({
      tabs: ["chats", "tasks", "space:inventory", "clients", "files"],
      titles: cached!.titles,
      icons: cached!.icons,
      known: false,
    });

    const live = resolveKinColdOpenDock({
      liveTabs: ["chats", "tasks", "money", "clients", "files"],
      liveTitles: { money: "Money" },
      liveIcons: { money: "money" },
      cached,
    });
    expect(live).toEqual({
      tabs: ["chats", "tasks", "money", "clients", "files"],
      titles: { money: "Money" },
      icons: { money: "money" },
      known: true,
    });
  });

  it("produces identical keys for unchanged docks and changes on title or icon updates", () => {
    const a = normalizeKinCachedDock(
      buildKinCachedDock({
        tabs: ["chats", "space:ops"],
        titles: { "space:ops": "Ops" },
        icons: { "space:ops": "wrench" },
      }),
    );
    const b = normalizeKinCachedDock(
      buildKinCachedDock({
        tabs: ["chats", "space:ops"],
        titles: { "space:ops": "Operations" },
        icons: { "space:ops": "wrench" },
      }),
    );
    expect(kinCachedDockKey(a)).toBe(kinCachedDockKey(a));
    expect(kinCachedDockKey(a)).not.toBe(kinCachedDockKey(b));
  });
});
