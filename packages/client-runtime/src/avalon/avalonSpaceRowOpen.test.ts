import { AvalonRecordKey, type AvalonSpaceList } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonRecordSpace,
  avalonRecordSpaceReached,
  avalonSpaceRowOpen,
  type AvalonSpaceRowReach,
} from "./avalonSpaceRowOpen.ts";

const ALL: AvalonSpaceRowReach = { clients: true, money: true, deals: true };
const NONE: AvalonSpaceRowReach = { clients: false, money: false, deals: false };
const block = (list: AvalonSpaceList, opens?: string) => ({
  source: { list },
  ...(opens === undefined ? {} : { opens }),
});
const key = (one: string) => AvalonRecordKey.make(one);

describe("avalonSpaceRowOpen", () => {
  it("keeps the block's own record page over any home", () => {
    expect(avalonSpaceRowOpen(block("work", "task"), key("W-1"), NONE)).toEqual({
      _tag: "page",
      page: "task",
      key: "W-1",
    });
  });

  it("opens a task from a list that names no page, whatever the reader's places", () => {
    expect(avalonSpaceRowOpen(block("work"), key("W-7"), NONE)).toEqual({
      _tag: "record",
      kind: "task",
      key: "W-7",
    });
    expect(avalonSpaceRowOpen(block("list:launch"), key("LAUNCH-2"), NONE)).toMatchObject({
      kind: "task",
    });
    expect(avalonSpaceRowOpen(block("projects"), key("P-3"), NONE)).toMatchObject({
      kind: "project",
    });
  });

  it("opens a home the reader reaches and leaves the row inert where they can't", () => {
    expect(avalonSpaceRowOpen(block("clients"), key("C-1"), ALL)).toMatchObject({ kind: "client" });
    expect(avalonSpaceRowOpen(block("clients"), key("C-1"), NONE)).toBeNull();
    expect(avalonSpaceRowOpen(block("invoices"), key("INV-4"), ALL)).toMatchObject({
      kind: "entry",
    });
    expect(avalonSpaceRowOpen(block("invoices"), key("INV-4"), NONE)).toBeNull();
    expect(avalonSpaceRowOpen(block("deals"), key("DL-2"), ALL)).toMatchObject({ kind: "deal" });
    expect(avalonSpaceRowOpen(block("work"), key("DL-2"), NONE)).toBeNull();
  });
});

describe("avalonRecordSpace", () => {
  it.each([
    ["task", "W-4", "tasks"],
    ["entry", "W-4", "tasks"],
    ["client", "C-1", "clients"],
    ["project", "P-2", "projects"],
    ["deal", "DL-4", "prospects"],
    ["entry", "DL-4", "prospects"],
    // What no Space draws keeps its own screen.
    ["entry", "INV-12", null],
    ["doc", "D-3", null],
  ] as const)("opens a %s %s in %s", (kind, one, space) => {
    expect(avalonRecordSpace(kind, key(one), false)).toBe(space);
  });

  it("keeps clients and projects on their own screens while Clients is off", () => {
    expect(avalonRecordSpace("client", key("C-1"), true)).toBeNull();
    expect(avalonRecordSpace("project", key("P-2"), true)).toBeNull();
    expect(avalonRecordSpace("task", key("W-4"), true)).toBe("tasks");
  });
});

describe("avalonRecordSpaceReached", () => {
  const spaces = [{ id: "tasks" }, { id: "clients" }, { id: "projects", archived: true }];
  it("opens a Space this person has", () => {
    expect(avalonRecordSpaceReached({ space: "tasks" }, spaces, false)).toEqual({ space: "tasks" });
    expect(avalonRecordSpaceReached({ space: "clients" }, spaces, true)).toEqual({
      space: "clients",
    });
  });

  it("keeps the record's own way in without a Space this person can see", () => {
    expect(avalonRecordSpaceReached({ space: "prospects" }, spaces, true)).toBeNull();
    expect(avalonRecordSpaceReached({ space: "projects" }, spaces, true)).toBeNull();
    expect(avalonRecordSpaceReached({ space: "clients" }, spaces, false)).toBeNull();
    expect(avalonRecordSpaceReached({ space: "tasks" }, [], true)).toBeNull();
  });

  it("waits until the host says which Spaces, and for Clients who sees every client", () => {
    expect(avalonRecordSpaceReached({ space: "tasks" }, null, true)).toBeUndefined();
    expect(avalonRecordSpaceReached({ space: "clients" }, spaces, null)).toBeUndefined();
  });
});
