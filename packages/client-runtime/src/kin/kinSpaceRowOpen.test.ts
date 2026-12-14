import { KinRecordKey, type KinSpaceList } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinRecordSpace,
  kinRecordSpaceReached,
  kinSpaceRowOpen,
  type KinSpaceRowReach,
} from "./kinSpaceRowOpen.ts";

const ALL: KinSpaceRowReach = { clients: true, money: true, deals: true };
const NONE: KinSpaceRowReach = { clients: false, money: false, deals: false };
const block = (list: KinSpaceList, opens?: string) => ({
  source: { list },
  ...(opens === undefined ? {} : { opens }),
});
const key = (one: string) => KinRecordKey.make(one);

describe("kinSpaceRowOpen", () => {
  it("keeps the block's own record page over any home", () => {
    expect(kinSpaceRowOpen(block("work", "task"), key("W-1"), NONE)).toEqual({
      _tag: "page",
      page: "task",
      key: "W-1",
    });
  });

  it("opens a task from a list that names no page, whatever the reader's places", () => {
    expect(kinSpaceRowOpen(block("work"), key("W-7"), NONE)).toEqual({
      _tag: "record",
      kind: "task",
      key: "W-7",
    });
    expect(kinSpaceRowOpen(block("list:launch"), key("LAUNCH-2"), NONE)).toMatchObject({
      kind: "task",
    });
    expect(kinSpaceRowOpen(block("projects"), key("P-3"), NONE)).toMatchObject({
      kind: "project",
    });
  });

  it("opens a home the reader reaches and leaves the row inert where they can't", () => {
    expect(kinSpaceRowOpen(block("clients"), key("C-1"), ALL)).toMatchObject({ kind: "client" });
    expect(kinSpaceRowOpen(block("clients"), key("C-1"), NONE)).toBeNull();
    expect(kinSpaceRowOpen(block("invoices"), key("INV-4"), ALL)).toMatchObject({
      kind: "entry",
    });
    expect(kinSpaceRowOpen(block("invoices"), key("INV-4"), NONE)).toBeNull();
    expect(kinSpaceRowOpen(block("deals"), key("DL-2"), ALL)).toMatchObject({ kind: "deal" });
    expect(kinSpaceRowOpen(block("work"), key("DL-2"), NONE)).toBeNull();
  });
});

describe("kinRecordSpace", () => {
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
    expect(kinRecordSpace(kind, key(one), false)).toBe(space);
  });

  it("keeps clients and projects on their own screens while Clients is off", () => {
    expect(kinRecordSpace("client", key("C-1"), true)).toBeNull();
    expect(kinRecordSpace("project", key("P-2"), true)).toBeNull();
    expect(kinRecordSpace("task", key("W-4"), true)).toBe("tasks");
  });
});

describe("kinRecordSpaceReached", () => {
  const spaces = [{ id: "tasks" }, { id: "clients" }, { id: "projects", archived: true }];
  it("opens a Space this person has", () => {
    expect(kinRecordSpaceReached({ space: "tasks" }, spaces, false)).toEqual({ space: "tasks" });
    expect(kinRecordSpaceReached({ space: "clients" }, spaces, true)).toEqual({
      space: "clients",
    });
  });

  it("keeps the record's own way in without a Space this person can see", () => {
    expect(kinRecordSpaceReached({ space: "prospects" }, spaces, true)).toBeNull();
    expect(kinRecordSpaceReached({ space: "projects" }, spaces, true)).toBeNull();
    expect(kinRecordSpaceReached({ space: "clients" }, spaces, false)).toBeNull();
    expect(kinRecordSpaceReached({ space: "tasks" }, [], true)).toBeNull();
  });

  it("waits until the host says which Spaces, and for Clients who sees every client", () => {
    expect(kinRecordSpaceReached({ space: "tasks" }, null, true)).toBeUndefined();
    expect(kinRecordSpaceReached({ space: "clients" }, spaces, null)).toBeUndefined();
  });
});
