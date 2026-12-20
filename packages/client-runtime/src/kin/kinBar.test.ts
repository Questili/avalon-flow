import type { KinShell } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinBarLayout } from "./kinBar.ts";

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
});
