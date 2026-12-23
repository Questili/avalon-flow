import type { AvalonEngineListBlock, AvalonEngineRow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonBoardDrop,
  avalonListCapabilities,
  avalonListMore,
  avalonPagesHeld,
  avalonViewControls,
  avalonViewNarrowed,
  avalonViewQuery,
} from "./lists.ts";

const makeBlock = (over: Partial<AvalonEngineListBlock> = {}): AvalonEngineListBlock => ({
  _tag: "list",
  id: "home.team",
  label: "Tasks",
  kind: "tasks",
  views: ["rows"],
  columns: [
    { name: "what", label: "Task", type: { _tag: "text" }, worked: false, editable: true },
    {
      name: "stage",
      label: "Status",
      type: {
        _tag: "choice",
        of: [
          { id: "open", label: "Not started" },
          { id: "doing", label: "In progress" },
          { id: "done", label: "Done" },
        ],
      },
      worked: false,
      editable: false,
    },
    {
      name: "owner",
      label: "Assigned to",
      type: { _tag: "person", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "project",
      label: "Project",
      type: { _tag: "link", kind: "projects", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "due",
      label: "Due",
      type: { _tag: "date", time: false },
      worked: false,
      editable: true,
    },
    {
      name: "value",
      label: "Value",
      type: { _tag: "money" },
      worked: false,
      editable: true,
    },
    {
      name: "notes",
      label: "Notes",
      type: { _tag: "text", long: true },
      worked: false,
      editable: true,
    },
  ],
  can: [
    { id: "start", kind: "tasks", label: "Start", asks: [], confirm: false, to: "doing" },
    {
      id: "finish",
      kind: "tasks",
      label: "Mark done",
      asks: [{ name: "note", label: "Note", type: { _tag: "text" }, need: true }],
      confirm: false,
      to: "done",
    },
    { id: "edit", kind: "tasks", label: "Edit task", asks: [], confirm: false },
  ],
  rows: [],
  count: 0,
  empty: "No tasks yet.",
  ...over,
});

describe("lists & views helpers", () => {
  it("normalizes filters/search and derives filter/sort/group controls and view capabilities", () => {
    const block = makeBlock();
    const controls = avalonViewControls(block);
    // Every shown column is filterable; link and long text are excluded from sort; date is groupable.
    expect(controls.filter.map((c) => c.name)).toEqual([
      "what",
      "stage",
      "owner",
      "project",
      "due",
      "value",
      "notes",
    ]);
    expect(controls.sort.map((c) => c.name)).toEqual(["what", "stage", "owner", "due", "value"]);
    expect(controls.group.map((c) => c.name)).toEqual(["stage", "owner", "project", "due"]);
    // An amount that can hold several currencies has no order.
    const mixed = block.columns.map((c) =>
      c.name === "value" ? { ...c, type: { _tag: "money" as const, mixed: true } } : c,
    );
    expect(avalonViewControls({ columns: mixed }).sort.map((c) => c.name)).not.toContain("value");

    const caps = avalonListCapabilities(block);
    expect(caps.views).toEqual(["rows", "board", "calendar", "table"]);
    expect(caps.boardBy).toBe("stage");
    expect(caps.calendarOn).toBe("due");

    // Read-only list with no moves and no editable choice/person/link gets no board view.
    const readOnly = makeBlock({
      can: [],
      columns: block.columns.map((c) => ({ ...c, editable: false })),
    });
    expect(avalonListCapabilities(readOnly).views).toEqual(["rows", "calendar", "table"]);
    expect(avalonListCapabilities(readOnly).boardBy).toBeUndefined();

    // Empty filters and whitespace search normalize out.
    expect(
      avalonViewQuery({
        search: "   ",
        filters: [
          { name: "what", contains: "  " },
          { name: "due", blank: true },
          { name: "value", min: 5000 },
        ],
        group: null,
      }),
    ).toEqual({
      filters: [
        { name: "due", blank: true },
        { name: "value", min: 5000 },
      ],
      group: null,
    });
    expect(avalonViewNarrowed({ group: "due" })).toBe(false);
    expect(avalonViewNarrowed({ filters: [{ name: "due", blank: true }] })).toBe(true);
  });

  it("checks board drops for stage moves, asking moves, and editable person/link lanes", () => {
    const block = makeBlock();
    const row: AvalonEngineRow = {
      id: "tasks:1",
      kind: "tasks",
      rev: 3,
      title: "Build API",
      cells: {
        stage: "open",
        owner: { _tag: "people", who: [{ id: "dev", name: "Dev" }] },
        project: { _tag: "links", to: [{ id: "projects:1", title: "App" }] },
      },
      can: ["start", "finish", "edit"],
    };
    const rowLook = { id: row.id, row, can: block.can };

    // Instant move
    expect(avalonBoardDrop(block, "stage", rowLook, "doing")).toEqual({
      _tag: "send",
      command: { do: "move", id: "tasks:1", rev: 3, by: "start" },
    });
    // Move that asks a field opens its dialog
    expect(avalonBoardDrop(block, "stage", rowLook, "done")._tag).toBe("ask");
    // Same stage is a no-op
    expect(avalonBoardDrop(block, "stage", rowLook, "open")).toEqual({ _tag: "no" });
    // Disallowed stage is refused
    expect(avalonBoardDrop(block, "stage", rowLook, "dropped")).toEqual({ _tag: "no" });

    // Editable person lane: already Dev -> no, Zoya -> edit command
    expect(avalonBoardDrop(block, "owner", rowLook, "dev")).toEqual({ _tag: "no" });
    expect(avalonBoardDrop(block, "owner", rowLook, "zoya")).toEqual({
      _tag: "send",
      command: { do: "edit", id: "tasks:1", rev: 3, with: { owner: "zoya" } },
    });
    // Editable link lane: already projects:1 -> no, projects:2 -> edit command
    expect(avalonBoardDrop(block, "project", rowLook, "projects:1")).toEqual({ _tag: "no" });
    expect(avalonBoardDrop(block, "project", rowLook, "projects:2")).toEqual({
      _tag: "send",
      command: { do: "edit", id: "tasks:1", rev: 3, with: { project: "projects:2" } },
    });

    // The lane of everything linked to what they can't open is no record to link to.
    expect(avalonBoardDrop(block, "project", rowLook, "private")).toEqual({ _tag: "no" });

    // Paging keeps full-match server count and deduplicates rows
    const page1 = makeBlock({ count: 5, rows: [row], next: "c1" });
    const row2: AvalonEngineRow = { ...row, id: "tasks:2", title: "Ship icons" };
    const merged = avalonListMore(page1, makeBlock({ count: 5, rows: [row, row2] }));
    expect(merged.count).toBe(5);
    expect(merged.rows.map((r) => r.id)).toEqual(["tasks:1", "tasks:2"]);
    expect(merged.next).toBeUndefined();

    // Load more reads one page under those held; once anything moved, all are read again.
    const held = { block: page1, pages: 1, read: "asked at 7" };
    expect(avalonPagesHeld(held, { read: "asked at 7", pages: 2 })).toEqual({
      block: page1,
      pages: 1,
    });
    expect(avalonPagesHeld(held, { read: "asked at 8", pages: 2 })).toEqual({
      block: null,
      pages: 0,
    });
    expect(avalonPagesHeld(held, { read: "asked at 7", pages: 1 })).toEqual({
      block: null,
      pages: 0,
    });
  });
});
