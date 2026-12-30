import type { AvalonEngineHistoryEntry } from "@t3tools/contracts/avalonEngineHistory";
import type { AvalonEngineRecordNote } from "@t3tools/contracts/avalonEngineNotes";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonEngineHistoryJoined,
  avalonEngineHistoryLine,
  avalonEngineUndoActive,
  avalonEngineUndoLeft,
  readAvalonEngineHistory,
} from "./history.ts";
import { avalonRecordStream } from "./stream.ts";

const makeEntry = (
  seq: number,
  over: Partial<AvalonEngineHistoryEntry> = {},
): AvalonEngineHistoryEntry => ({
  seq,
  at: 1_797_919_200_000 + seq * 1_000,
  record: { id: "tasks:1", kind: "tasks", title: "Build the API", one: "Task", own: true },
  op: "edit",
  who: { id: "rhea", name: "Rhea" },
  summary: `Changed step ${seq}`,
  changes: [],
  ...over,
});

describe("engine history helpers", () => {
  it("joins comments and changes in the order each was saved, and never past what is read of either", () => {
    const step = (seq: number, to: string, at = seq) =>
      makeEntry(seq, {
        op: "move",
        at,
        summary: `Moved to ${to}`,
        changes: [{ field: "stage", label: "Stage", from: "Before", to }],
      });
    const note = (seq: number, at: number) =>
      ({ noteId: `n${seq}`, seq, createdAt: at }) as AvalonEngineRecordNote;
    const ask = {
      // The host's clock stepped back between the first two.
      entries: [
        step(5, "Doing", 50),
        makeEntry(4, { at: 30 }),
        step(3, "Doing", 32),
        step(2, "Open", 20),
      ],
      notes: [note(1, 10), note(2, 25), note(3, 45)],
      moreEntries: false,
      moreNotes: false,
      all: false,
      open: false,
    };
    const ids = (over: Partial<typeof ask>) => {
      const { earlier, items } = avalonRecordStream({ ...ask, ...over });
      return [items.map((one) => one.id.replace(/^change:|:tasks:1$|^note:/g, "")), earlier];
    };
    // The first time it was at "Doing" says nothing more than the last.
    expect(ids({})).toEqual([["5", "n3", "4", "n2", "2", "n1"], null]);
    expect(ids({ all: true })).toEqual([
      ["5", "n3", "4", "3", "n2"],
      { entries: false, notes: false },
    ]);
    expect(ids({ all: true, open: true })[0]).toHaveLength(7);
    // A comment from before the last change read waits for the changes between them.
    expect(ids({ moreEntries: true, open: true })).toEqual([
      ["5", "n3", "4", "n2", "2"],
      { entries: true, notes: false },
    ]);
    expect(ids({ notes: [note(3, 45)], moreNotes: true, open: true })).toEqual([
      ["5", "n3"],
      { entries: false, notes: true },
    ]);

    const newest = [makeEntry(10), makeEntry(9), makeEntry(8), makeEntry(7), makeEntry(6)];
    const joined = avalonEngineHistoryJoined(newest, [makeEntry(7), makeEntry(5), makeEntry(4)]);
    expect(joined.map((e) => e.seq)).toEqual([10, 9, 8, 7, 6, 5, 4]);
  });

  it("formats provenance for agent turns, coding agents, for-whom, and checks undo expiry", () => {
    const now = 1_797_919_250_000;
    const agentLine = avalonEngineHistoryLine(
      makeEntry(1, {
        via: { kind: "agent", id: "chief", name: "Chief of Staff" },
        forWhom: { id: "dev", name: "Dev" },
      }),
      { now },
    );
    expect(agentLine.who).toBe("Rhea");
    expect(agentLine.forWhom).toBe("Dev");
    expect(agentLine.through).toBe("Chief of Staff");

    const keyLine = avalonEngineHistoryLine(
      makeEntry(2, {
        via: { kind: "coding_agent", id: "k1", name: "Work laptop" },
      }),
      { now },
    );
    expect(keyLine.through).toBe("coding agent “Work laptop”");

    const undoLine = avalonEngineHistoryLine(
      makeEntry(3, { via: { kind: "undo", name: "Undo" } }),
      {
        now,
      },
    );
    expect(undoLine.through).toBeNull();

    // The page's clock moves once a minute, so a fresh change can be ahead of it.
    const when = (at: string) =>
      avalonEngineHistoryLine(makeEntry(4, { at: Date.parse(at) }), {
        now: Date.parse("2026-12-22T10:05:00+05:30"),
        zone: "America/New_York",
        readerZone: "Asia/Kolkata",
        locale: "en-IN",
      }).when;
    expect(when("2026-12-22T10:05:40+05:30")).toBe("Just now");
    expect(when("2026-12-22T09:50:00+05:30")).toBe("15 minutes ago");
    // The reader's day, not the company's: both of these are the 21st in New York.
    expect(when("2026-12-22T00:30:00+05:30")).toBe("Today, 12:30 am");
    expect(when("2026-12-21T16:10:00+05:30")).toBe("Yesterday, 4:10 pm");
    expect(when("2026-12-15T16:10:00+05:30")).toBe("15 Dec, 4:10 pm");

    expect(
      avalonEngineUndoActive({ seq: 3, until: now + 5_000, allowed: true }, now),
    ).not.toBeNull();
    expect(avalonEngineUndoActive({ seq: 3, until: now - 1, allowed: true }, now)).toBeNull();
    expect(avalonEngineUndoLeft(now + 5_000, now)).toBe(5_000);
    expect(avalonEngineUndoLeft(now - 1, now)).toBe(0);
    // A device whose clock is a month slow still shows the page: no timer runs longer than this.
    expect(avalonEngineUndoLeft(now + 31 * 86_400_000, now)).toBe(2_147_483_647);
  });

  it("keeps every line when new changes push some off the first page after earlier ones were read", async () => {
    let newest = 6;
    const host = async (before: number | undefined) => {
      const from = before === undefined ? newest : before - 1;
      const entries = [from, from - 1].filter((seq) => seq > 0).map((seq) => makeEntry(seq));
      const last = entries.at(-1)!.seq;
      return {
        ok: true as const,
        value: {
          record: "tasks:1",
          entries,
          ...(last > 1 ? { next: last, older: last - 1 } : {}),
        },
      };
    };
    const seqs = async (depth: number) => {
      const read = await readAvalonEngineHistory(host, depth);
      return read.ok ? [read.value.entries.map((one) => one.seq), read.value.older] : read.problem;
    };
    expect(await seqs(0)).toEqual([[6, 5], 4]);
    newest = 9;
    expect(await seqs(4)).toEqual([[9, 8, 7, 6], 5]);
    expect(await seqs(99)).toEqual([[9, 8, 7, 6, 5, 4, 3, 2, 1], undefined]);
  });
});
