import type { AvalonEngineTransferCheck } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonImportMergeAnswers,
  avalonImportStaleReview,
  type AvalonImportAnswers,
  type AvalonImportReview,
} from "./importing.ts";

const baseCheck: AvalonEngineTransferCheck = {
  space: "directory",
  kind: "entries",
  kindLabel: "Entries",
  rows: 2,
  fields: [
    { name: "name", label: "Name", kind: "text", need: true, hasStart: false },
    { name: "email", label: "Email", kind: "text", need: false, hasStart: false },
  ],
  columns: [
    { index: 0, header: "Name", sample: "Orbit Studio", target: "name", guessed: true },
    { index: 1, header: "Email", sample: "a@o.test", target: "email", guessed: true },
  ],
  mapping: { columns: ["name", "email"], adds: [] },
  ready: true,
  willAdd: 2,
  skippedCount: 0,
  asks: {
    links: [],
    moreLinks: 0,
    lookAlikes: [],
    lookAlikeRows: [],
    newLinks: [{ field: "company", label: "Company", count: 1, names: ["Orbit"], adding: false }],
  },
  problems: [],
  moreProblems: 0,
  problemRows: [],
  notices: [],
  preview: [{ row: 1, line: 2, status: "ok", values: { name: "Orbit Studio", email: "a@o.test" } }],
  fingerprint: "fp-1",
};

const baseReview: AvalonImportReview = {
  check: baseCheck,
  source: { _tag: "paste", text: "Name,Email\nOrbit Studio,a@o.test" },
  label: "contacts.csv",
  answers: {
    mapping: baseCheck.mapping,
    edits: {},
    links: {},
    skipRows: [],
    keepBoth: [],
    joinRows: [],
  },
  requestId: "req-1",
};

describe("avalonImportStaleReview", () => {
  it("clears ready and projects pending mapping, newLinks, and skip choices onto the review", () => {
    const stale = avalonImportStaleReview(baseReview, {
      ...baseReview.answers,
      mapping: { columns: ["name", "skip"], adds: ["company"] },
      skipRows: [2],
    });

    expect(stale.check.ready).toBe(false);
    expect(stale.check.mapping).toEqual({ columns: ["name", "skip"], adds: ["company"] });
    expect(stale.check.columns.map((column) => column.target)).toEqual(["name", "skip"]);
    expect(stale.check.asks.newLinks?.[0]?.adding).toBe(true);
    expect(stale.answers.skipRows).toEqual([2]);
  });
});

describe("avalonImportMergeAnswers", () => {
  const empty: AvalonImportAnswers = {
    edits: {},
    links: {},
    skipRows: [],
    keepBoth: [],
    joinRows: [],
  };

  it("clears a failed skip when the row is later kept, joined, linked, or edited", () => {
    const skipped = avalonImportMergeAnswers(empty, { skipRows: [2, 3] });

    const kept = avalonImportMergeAnswers(skipped, { keepBoth: [3] });
    expect(kept.skipRows).toEqual([2]);
    expect(kept.keepBoth).toEqual([3]);

    const joined = avalonImportMergeAnswers(skipped, { joinRows: [3] });
    expect(joined.skipRows).toEqual([2]);
    expect(joined.joinRows).toEqual([3]);

    const linked = avalonImportMergeAnswers(skipped, { links: { "3": { owner: "person-1" } } });
    expect(linked.skipRows).toEqual([2]);
    expect(linked.links).toEqual({ "3": { owner: "person-1" } });

    const edited = avalonImportMergeAnswers(skipped, { edits: { "3": { email: "a@b.test" } } });
    expect(edited.skipRows).toEqual([2]);
    expect(edited.edits).toEqual({ "3": { email: "a@b.test" } });
  });

  it("clears prior keepBoth, joinRows, edits, and links when a row is later skipped", () => {
    const base: AvalonImportAnswers = {
      edits: { "2": { email: "keep@b.test" }, "3": { email: "drop@b.test" } },
      links: { "3": { owner: "person-1" } },
      skipRows: [],
      keepBoth: [2, 3],
      joinRows: [3],
    };
    const next = avalonImportMergeAnswers(base, { skipRows: [3] });
    expect(next.skipRows).toEqual([3]);
    expect(next.keepBoth).toEqual([2]);
    expect(next.joinRows).toEqual([]);
    expect(next.edits).toEqual({ "2": { email: "keep@b.test" } });
    expect(next.links).toEqual({});
  });
});
