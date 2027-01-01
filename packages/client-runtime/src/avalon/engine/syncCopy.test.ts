import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";
import type { AvalonEngineSourceLine } from "@t3tools/contracts/avalonEngineSync";

import { avalonSourceLines } from "./syncCopy.ts";

const MINUTE = 60_000;
const NOW = 1_000_000 * MINUTE;
const line = (more: Partial<AvalonEngineSourceLine> = {}): AvalonEngineSourceLine => ({
  syncId: "sync_1",
  kind: "parts",
  kindLabel: "Parts",
  label: "Stockbook",
  state: "current",
  readAt: NOW - 20 * MINUTE,
  nextAt: NOW + 10 * MINUTE,
  leftCount: 0,
  fields: [],
  ...more,
});
const said = (lines: ReadonlyArray<AvalonEngineSourceLine>, now = NOW) =>
  avalonSourceLines(lines, now, (at) => `${(NOW - at) / MINUTE} min ago`, mSource as never).map(
    ({ tone, text }) => [tone, text],
  );

describe("avalonSourceLines", () => {
  it("never shows a list as current once its next read is overdue, however often that is", () => {
    expect(said([line()])).toEqual([["plain", "From Stockbook, read 20 min ago"]]);
    expect(said([line({ nextAt: NOW + 300 * MINUTE })], NOW + 200 * MINUTE)[0]![0]).toBe("plain");
    expect(said([line()], NOW + 21 * MINUTE)).toEqual([
      ["late", "Not up to date with Stockbook. Last read 20 min ago."],
    ]);
  });

  it("speaks for several lists with the oldest of them, and apart when they differ", () => {
    const older = line({ syncId: "sync_2", kindLabel: "Moves", readAt: NOW - 25 * MINUTE });
    expect(said([line(), older])).toEqual([["plain", "From Stockbook, read 25 min ago"]]);
    expect(said([line(), { ...older, state: "late", why: "key_refused" }])).toEqual([
      ["plain", "Parts: From Stockbook, read 20 min ago"],
      ["late", "Moves: Stockbook didn't accept its key. Last read 25 min ago."],
    ]);
  });
});
