import { KinListId, type KinListDefinition, type KinSpaceView } from "@t3tools/contracts";
import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  kinSpaceArchiveImpact,
  kinSpaceArchiveReceipt,
  kinSpaceSourceLists,
} from "./kinTeamLayout.ts";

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
  it("lists active workflows on a team Space, including another owner’s, and omits inactive ones", () => {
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
        {
          id: "p2",
          name: "Notify ops on urgent tasks",
          rev: 1,
          status: "active",
          otherMaker: "Meera",
          summary: "",
          manual: false,
        },
        { id: "p3", name: "Weekly digest", rev: 1, status: "paused", summary: "", manual: false },
        { id: "p4", name: "Draft handoff", rev: 1, status: "draft", summary: "", manual: false },
      ],
    });
    expect(kinSpaceArchiveImpact(view, mFallback)).toBe(
      "These workflows will pause:\nChase open invoices\nNotify ops on urgent tasks",
    );
  });

  it("shows no workflow list when a team Space has no active workflows or waiting runs", () => {
    const view = spaceView({
      processes: [
        { id: "p1", name: "Paused flow", rev: 1, status: "paused", summary: "", manual: false },
      ],
    });
    expect(kinSpaceArchiveImpact(view, mFallback)).toBe("Nothing runs from this Space.");
  });

  it("names paused workflows with waiting runs, alone and alongside active workflows", () => {
    const waitingOnly = spaceView({
      processes: [
        {
          id: "p1",
          name: "Weekly digest",
          rev: 1,
          status: "paused",
          summary: "",
          manual: false,
          pending: true,
        },
        { id: "p2", name: "Idle paused", rev: 1, status: "paused", summary: "", manual: false },
      ],
    });
    expect(kinSpaceArchiveImpact(waitingOnly, mFallback)).toBe(
      "Waiting runs on these paused workflows will stop:\nWeekly digest",
    );

    const both = spaceView({
      processes: [
        {
          id: "p1",
          name: "Chase open invoices",
          rev: 1,
          status: "active",
          summary: "",
          manual: false,
        },
        {
          id: "p2",
          name: "Weekly digest",
          rev: 1,
          status: "paused",
          summary: "",
          manual: false,
          pending: true,
        },
        { id: "p3", name: "Idle paused", rev: 1, status: "paused", summary: "", manual: false },
      ],
    });
    expect(kinSpaceArchiveImpact(both, mFallback)).toBe(
      "These workflows will pause:\nChase open invoices\n\nWaiting runs on these paused workflows will stop:\nWeekly digest",
    );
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

it("uses the archive result, including names with punctuation, and preserves older host receipts", () => {
  const result = { ok: true as const, rev: 2, receipt: "Host receipt" };
  expect(kinSpaceArchiveReceipt(result, true, mFallback)).toBe("Host receipt");
  expect(kinSpaceArchiveReceipt({ ...result, pausedWorkflows: [] }, false, mFallback)).toBe(
    "Space archived.",
  );
  expect(
    kinSpaceArchiveReceipt(
      { ...result, pausedWorkflows: ['Send "Thanks"', "Check, then file"] },
      true,
      mFallback,
    ),
  ).toBe('Team space archived. Paused: Send "Thanks", Check, then file');
});
