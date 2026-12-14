import { KinRecordKey, type KinSpaceList } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinSpaceRowOpen, type KinSpaceRowReach } from "./kinSpaceRowOpen.ts";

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
