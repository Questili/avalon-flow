import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  buildAvalonCachedDock,
  AvalonCachedDockStoredSchema,
  avalonCachedDockKey,
  normalizeAvalonCachedDock,
  resolveAvalonColdOpenDock,
} from "./avalonDockCache.ts";

describe("avalonDockCache", () => {
  const decode = Schema.decodeUnknownSync(AvalonCachedDockStoredSchema);

  it("decodes legacy built-in arrays and migrates docs to files", () => {
    const stored = decode(["chats", "tasks", "docs"]);
    expect(normalizeAvalonCachedDock(stored)).toEqual({
      tabs: ["chats", "tasks", "files"],
      titles: {},
      icons: {},
    });
  });

  it("persists and resolves custom space tabs with titles and icons across cold open", () => {
    const livePayload = buildAvalonCachedDock({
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
    const cached = normalizeAvalonCachedDock(decoded);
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

    const coldOpen = resolveAvalonColdOpenDock({ liveTabs: null, cached });
    expect(coldOpen).toEqual({
      tabs: ["chats", "tasks", "space:inventory", "clients", "files"],
      titles: cached!.titles,
      icons: cached!.icons,
      known: false,
    });

    const live = resolveAvalonColdOpenDock({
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
    const a = normalizeAvalonCachedDock(
      buildAvalonCachedDock({
        tabs: ["chats", "space:ops"],
        titles: { "space:ops": "Ops" },
        icons: { "space:ops": "wrench" },
      }),
    );
    const b = normalizeAvalonCachedDock(
      buildAvalonCachedDock({
        tabs: ["chats", "space:ops"],
        titles: { "space:ops": "Operations" },
        icons: { "space:ops": "wrench" },
      }),
    );
    expect(avalonCachedDockKey(a)).toBe(avalonCachedDockKey(a));
    expect(avalonCachedDockKey(a)).not.toBe(avalonCachedDockKey(b));
  });
});
