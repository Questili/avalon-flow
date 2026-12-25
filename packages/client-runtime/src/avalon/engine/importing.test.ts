import type { AvalonEngineTransferCheck } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonImportStaleReview, type AvalonImportReview } from "./importing.ts";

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
