import type { AvalonEngineTransferCheck } from "@t3tools/contracts/avalonEngineTransfer";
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

  it("preserves checked joinRows when a joined row is also marked keepBoth", () => {
    const checked: AvalonImportAnswers = {
      ...empty,
      joinRows: [2, 3],
    };
    const next = avalonImportMergeAnswers(checked, checked, { keepBoth: [3] });
    expect(next.joinRows).toEqual([2, 3]);
    expect(next.keepBoth).toEqual([3]);
  });

  it("drops failed pending skipRows or joinRows for a row replaced by keepBoth, link, or edit while keeping untouched rows", () => {
    const failedSkip = avalonImportMergeAnswers(empty, empty, { skipRows: [2, 3] });

    const keptFromSkip = avalonImportMergeAnswers(empty, failedSkip, { keepBoth: [3] });
    expect(keptFromSkip.skipRows).toEqual([2]);
    expect(keptFromSkip.keepBoth).toEqual([3]);

    const linkedFromSkip = avalonImportMergeAnswers(empty, failedSkip, {
      links: { "3": { owner: "person-1" } },
    });
    expect(linkedFromSkip.skipRows).toEqual([2]);
    expect(linkedFromSkip.links).toEqual({ "3": { owner: "person-1" } });

    const editedFromSkip = avalonImportMergeAnswers(empty, failedSkip, {
      edits: { "3": { email: "a@b.test" } },
    });
    expect(editedFromSkip.skipRows).toEqual([2]);
    expect(editedFromSkip.edits).toEqual({ "3": { email: "a@b.test" } });

    const failedJoin = avalonImportMergeAnswers(empty, empty, { joinRows: [3] });
    const keptFromJoin = avalonImportMergeAnswers(empty, failedJoin, { keepBoth: [3] });
    expect(keptFromJoin.joinRows).toEqual([]);
    expect(keptFromJoin.keepBoth).toEqual([3]);
  });

  it("keeps checked edits and links when skipping a row, while dropping failed pending edits for that row", () => {
    const checked: AvalonImportAnswers = {
      ...empty,
      edits: { "3": { email: "checked@b.test" } },
      links: { "3": { owner: "person-1" } },
    };
    const skippedChecked = avalonImportMergeAnswers(checked, checked, { skipRows: [3] });
    expect(skippedChecked.skipRows).toEqual([3]);
    expect(skippedChecked.edits).toEqual({ "3": { email: "checked@b.test" } });
    expect(skippedChecked.links).toEqual({ "3": { owner: "person-1" } });

    const failedEdit = avalonImportMergeAnswers(empty, empty, {
      edits: { "3": { email: "failed@b.test" } },
    });
    const skippedFailed = avalonImportMergeAnswers(empty, failedEdit, { skipRows: [3] });
    expect(skippedFailed.skipRows).toEqual([3]);
    expect(skippedFailed.edits).toEqual({});
  });
});
