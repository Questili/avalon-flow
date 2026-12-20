import type { KinShell } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinBarLayout, kinBarMutationCurrent, kinBarPersonalMutation } from "./kinBar.ts";

describe("kinBarLayout", () => {
  const shell: KinShell = {
    rev: 1,
    sections: [
      { id: "clients", on: true },
      { id: "money", on: true },
      { id: "list:bookings", on: true, dock: true },
    ],
  };

  it("omits legacy list:* choices while keeping custom Spaces intact and safely ignoring persisted list:* pins", () => {
    const layout = kinBarLayout({
      destinations: ["chats", "tasks", "money", "clients", "files"],
      shell,
      seesClients: true,
      bar: {
        team: { rev: 1, tabs: null },
        personal: { rev: 1, tabs: ["tasks", "list:bookings", "space:ops"] },
      },
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "ops", name: "Operations", shared: true },
      ],
      lists: [{ list: "bookings", name: "Bookings" }],
    });

    expect(layout.choices.some((choice) => choice.id.startsWith("list:"))).toBe(false);
    expect(layout.choices.some((choice) => choice.id === "space:ops")).toBe(true);
    expect(layout.defaults.some((tab) => tab.startsWith("list:"))).toBe(false);
    expect(layout.tabs).toEqual(["chats", "tasks", "space:ops", "files"]);
  });

  it("honors custom Chats and Files positions across 5 tabs while normalizing legacy arrays", () => {
    const base = {
      destinations: ["chats", "tasks", "money", "clients", "files"] as const,
      shell,
      seesClients: true,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "money", name: "Money" },
        { id: "clients", name: "Clients" },
        { id: "ops", name: "Operations", shared: true as const },
      ],
      lists: [],
    };

    const reordered = kinBarLayout({
      ...base,
      bar: {
        team: { rev: 1, tabs: null },
        personal: { rev: 2, tabs: ["tasks", "chats", "money", "files", "clients"] },
      },
    });
    expect(reordered.tabs).toEqual(["tasks", "chats", "money", "files", "clients"]);

    // Partial fixed-tab order inserts missing Chats at start / Files at end.
    const partial = kinBarLayout({
      ...base,
      bar: {
        team: { rev: 1, tabs: null },
        personal: { rev: 2, tabs: ["tasks", "chats", "money"] },
      },
    });
    expect(partial.tabs).toEqual(["tasks", "chats", "money", "files"]);

    // Without Files destination, Files is omitted while Chats position is kept.
    const noFiles = kinBarLayout({
      ...base,
      destinations: ["chats", "tasks", "money", "clients"],
      bar: {
        team: { rev: 1, tabs: null },
        personal: { rev: 2, tabs: ["tasks", "files", "chats", "money"] },
      },
    });
    expect(noFiles.tabs).toEqual(["tasks", "chats", "money"]);
  });
});

describe("kinBarPersonalMutation with reordered Chats and Files", () => {
  const customBar = {
    team: { rev: 1, tabs: null },
    personal: { rev: 3, tabs: ["tasks", "chats", "money", "files"] },
  } as const;

  it("preserves Chats and Files positions on toggle, replace, and swap, counting only removable Spaces against the 3-pin cap", () => {
    const current = kinBarMutationCurrent(customBar, ["tasks", "chats", "money", "files"]);
    expect(current).toEqual(["tasks", "chats", "money", "files"]);

    // Adding a 3rd Space inserts before trailing Files without treating Chats/Files as pins.
    expect(
      kinBarPersonalMutation({
        bar: customBar,
        current,
        action: { kind: "toggle", tab: "clients" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 3,
      tabs: ["tasks", "chats", "money", "clients", "files"],
    });

    // Adding a 4th Space reports full with only the 3 removable Spaces.
    const fullTabs = ["tasks", "chats", "money", "clients", "files"] as const;
    expect(
      kinBarPersonalMutation({
        bar: customBar,
        current: fullTabs,
        action: { kind: "toggle", tab: "space:ops" },
      }),
    ).toEqual({
      kind: "full",
      current: ["tasks", "money", "clients"],
    });

    // Replacing a Space keeps Chats and Files in place.
    expect(
      kinBarPersonalMutation({
        bar: customBar,
        current: fullTabs,
        action: { kind: "replace", replace: "money", add: "space:ops" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 3,
      tabs: ["tasks", "chats", "space:ops", "clients", "files"],
    });

    // Swapping two Spaces keeps Chats and Files in place.
    expect(
      kinBarPersonalMutation({
        bar: customBar,
        current: fullTabs,
        action: { kind: "swap", tab: "tasks", with: "clients" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 3,
      tabs: ["clients", "chats", "money", "tasks", "files"],
    });

    // Unpinning a Space keeps Chats and Files in place.
    expect(
      kinBarPersonalMutation({
        bar: customBar,
        current,
        action: { kind: "toggle", tab: "tasks" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 3,
      tabs: ["chats", "money", "files"],
    });
  });

  it("appends at the end when Files is not last", () => {
    const filesFirstBar = {
      team: { rev: 1, tabs: null },
      personal: { rev: 1, tabs: ["files", "chats", "tasks"] },
    } as const;
    expect(
      kinBarPersonalMutation({
        bar: filesFirstBar,
        current: ["files", "chats", "tasks"],
        action: { kind: "toggle", tab: "money" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 1,
      tabs: ["files", "chats", "tasks", "money"],
    });
  });
});
