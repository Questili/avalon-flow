import { KinListId, type KinListDefinition, type KinSpaceView } from "@t3tools/contracts";
import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { kinSpaceArchiveImpact, kinSpaceSourceLists } from "./kinTeamLayout.ts";

const spaceView = (patch: Partial<KinSpaceView> = {}): KinSpaceView => ({
  space: "team-ops00001" as KinSpaceView["space"],
  body: { version: 1, name: "Team ops", pages: [{ id: "home", blocks: [] }] },
  from: "starter",
  rev: 1,
  history: [],
  can: { add: [] },
  me: "person:owner",
  people: [],
  lists: [],
  team: { rev: 1, edit: true, manage: true, shown: true },
  ...patch,
});

const list = (id: string, patch: Partial<KinListDefinition>): KinListDefinition => ({
  list: KinListId.make(id),
  name: id as KinListDefinition["name"],
  prefix: "EQ",
  builtIn: false,
  states: ["open", "done"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  team: true,
  teamSince: 0,
  amount: false,
  currency: "INR",
  archivedAt: null,
  rev: 1,
  open: 0,
  ...patch,
});

describe("kinSpaceSourceLists", () => {
  it("offers only active company lists shared with the team, as list refs", () => {
    const lists = [
      list("equipment", {}),
      list("work", { builtIn: true }),
      list("ledger", { bankRegister: true }),
      list("bank_transactions", {}),
      list("expenses", {}),
      list("private_notes", { team: false, teamSince: null }),
      list("old_kit", { archivedAt: "2026-11-01T00:00:00.000Z" as never }),
      list("salaries", { sensitive: true }),
    ];
    expect(kinSpaceSourceLists(lists, undefined)).toEqual([
      { ref: "list:equipment", name: "equipment" },
    ]);
  });
});

describe("kinSpaceArchiveImpact", () => {
  it("lists only active workflows on a team Space and appends a hidden count", () => {
    const view = spaceView({
      processes: [
        {
          id: "p1",
          name: "Chase open invoices",
          rev: 1,
          status: "active",
          summary: "",
          manual: false,
        },
        { id: "p2", name: "Weekly digest", rev: 1, status: "paused", summary: "", manual: false },
        { id: "p3", name: "Draft handoff", rev: 1, status: "draft", summary: "", manual: false },
      ],
      team: { rev: 1, edit: true, manage: true, shown: true, hiddenWorkflows: 2 },
    });
    expect(kinSpaceArchiveImpact(view, mFallback)).toBe(
      "These workflows will pause:\nChase open invoices\nand 2 more",
    );
  });

  it("reports hidden workflows without naming them when none are visible", () => {
    const oneHidden = spaceView({
      team: { rev: 1, edit: true, manage: true, shown: true, hiddenWorkflows: 1 },
    });
    const twoHidden = spaceView({
      team: { rev: 1, edit: true, manage: true, shown: true, hiddenWorkflows: 2 },
    });
    expect(kinSpaceArchiveImpact(oneHidden, mFallback)).toBe("1 workflow will pause.");
    expect(kinSpaceArchiveImpact(twoHidden, mFallback)).toBe("2 workflows will pause.");
  });

  it("shows no workflow list when a team Space has no active workflows", () => {
    const view = spaceView({
      processes: [
        { id: "p1", name: "Paused flow", rev: 1, status: "paused", summary: "", manual: false },
      ],
    });
    expect(kinSpaceArchiveImpact(view, mFallback)).toBe("Nothing runs from this Space.");
  });

  it("matches the private Space wording with and without active workflows", () => {
    const active = spaceView({
      space: "mine-rota00001" as KinSpaceView["space"],
      privateArchived: false,
      team: undefined,
      processes: [
        {
          id: "p1",
          name: "Check the new rota",
          rev: 1,
          status: "active",
          summary: "",
          manual: false,
        },
      ],
    });
    const empty = spaceView({
      space: "mine-rota00001" as KinSpaceView["space"],
      privateArchived: false,
      team: undefined,
    });
    expect(kinSpaceArchiveImpact(active, mFallback)).toBe(
      "These workflows will pause:\nCheck the new rota",
    );
    expect(kinSpaceArchiveImpact(empty, mFallback)).toBe("Nothing runs from this Space.");
  });
});
