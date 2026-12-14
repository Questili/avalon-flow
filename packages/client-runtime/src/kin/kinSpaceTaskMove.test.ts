import { describe, expect, it } from "vite-plus/test";

import {
  KIN_SPACE_MOVE_TITLE,
  kinSpaceMoveGroups,
  kinSpaceMoveOrder,
  kinSpaceMoveRank,
  kinSpaceSummaryLeads,
} from "./kinSpaceTaskMove.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const dueAt = (days: number) => NOW + days * DAY;

describe("kinSpaceTaskMove", () => {
  it("groups by move and places overdue and soonest due ahead of undated work", () => {
    const rows = [
      { key: "undated-mine", state: "open", mine: true, days: null, dueMs: null },
      { key: "later-mine", state: "open", mine: true, days: 20, dueMs: dueAt(20) },
      { key: "soon-mine", state: "open", mine: true, days: 2, dueMs: dueAt(2) },
      { key: "overdue-mine", state: "open", mine: true, days: -2, dueMs: dueAt(-2) },
      { key: "working-undated", state: "doing", mine: true, days: null, dueMs: null },
      { key: "waiting-mine", state: "waiting", mine: true, days: 1, dueMs: dueAt(1) },
      { key: "other-overdue", state: "open", mine: false, days: -1, dueMs: dueAt(-1) },
      { key: "other-doing", state: "doing", mine: false, days: null, dueMs: null },
      { key: "other-open", state: "open", mine: false, days: null, dueMs: null },
      { key: "done", state: "done", mine: true, days: -5, dueMs: dueAt(-5) },
    ];
    const groups = kinSpaceMoveGroups(rows, kinSpaceMoveRank, false).map((group) => [
      group.move,
      group.rows.map((row) => row.key),
    ]);
    expect(groups).toEqual([
      ["needsYou", ["overdue-mine", "soon-mine", "working-undated"]],
      ["waiting", ["other-overdue", "waiting-mine", "other-doing"]],
      ["comingUp", ["later-mine", "undated-mine", "other-open"]],
      ["closed", ["done"]],
    ]);
    expect(KIN_SPACE_MOVE_TITLE).toEqual({
      needsYou: "Waiting on you",
      waiting: "Waiting on others",
      comingUp: "Coming up",
      closed: "Closed",
    });
  });

  it("keeps the host order inside each move group when explicit sorting is set", () => {
    const rows = [
      { key: "soon", state: "open", mine: true, days: 2, dueMs: dueAt(2) },
      { key: "overdue", state: "open", mine: true, days: -1, dueMs: dueAt(-1) },
    ];
    expect(
      kinSpaceMoveGroups(rows, kinSpaceMoveRank, true)
        .find((group) => group.move === "needsYou")
        ?.rows.map((row) => row.key),
    ).toEqual(["soon", "overdue"]);
    expect(
      kinSpaceMoveOrder({ late: false, dueMs: null }, { late: true, dueMs: dueAt(-1) }),
    ).toBeGreaterThan(0);
  });

  it("marks summaryLeads only for ungrouped move-ordered lists with a matching page figure", () => {
    const workFigure = { source: { list: "work" as const } };
    const dealsFigure = { source: { list: "deals" as const } };
    expect(kinSpaceSummaryLeads({ byMove: true, list: "work", figures: [workFigure] })).toBe(true);
    expect(kinSpaceSummaryLeads({ byMove: false, list: "work", figures: [workFigure] })).toBe(
      false,
    );
    expect(kinSpaceSummaryLeads({ byMove: true, list: "work", figures: [dealsFigure] })).toBe(
      false,
    );
    expect(kinSpaceSummaryLeads({ byMove: true, list: "work", figures: undefined })).toBe(false);
  });
});
