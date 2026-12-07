// @effect-diagnostics globalDate:off - Fixtures build days relative to a fixed clock.
import {
  KinSpaceBodyRead,
  type KinCash,
  type KinMoneySummary,
  type KinSpaceBlock,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { kinSpaceScreen, type KinSpacePart } from "./kinSpace.ts";

// One definition drawn for one viewer: order and columns, names, hidden parts, parts the host left
// out for this viewer, and a block from a newer kit. Invented company and amounts.

const decodeBody = Schema.decodeUnknownSync(KinSpaceBodyRead);
const now = new Date("2026-12-01T09:30:00.000Z");
const inr = (minor: number) => ({ minor, currency: "INR" });

const summary: KinMoneySummary = {
  asOf: "2026-12-01T09:30:00.000Z",
  timeZone: "Asia/Kolkata",
  thisMonth: "2026-12",
  lastMonth: "2026-11",
  financialYear: "FY2026-27",
  owed: {
    total: [inr(4_720_000)],
    overdue: [inr(4_720_000)],
    invoices: 1,
    overdueInvoices: 1,
    byClient: [],
  },
  received: { thisMonth: [], lastMonth: [] },
  receivedThisFinancialYear: [],
  spent: { thisMonth: { total: [], byCategory: [] }, lastMonth: { total: [], byCategory: [] } },
  spentThisFinancialYear: [],
  upcoming: [],
  upcomingTotal: 2,
  series: [],
};
const cash: KinCash = {
  asOf: summary.asOf,
  today: "2026-12-01",
  timeZone: "Asia/Kolkata",
  known: false,
  accounts: [],
  notOfRecord: [],
  byCurrency: [],
  figures: [],
};
const lists = ["invoices", "expenses"].map(
  (list) => ({ list, name: list, builtIn: true, states: [] }) as never,
);

const PRESET: ReadonlyArray<KinSpaceBlock> = [
  { id: "bank", type: "figure", of: "bank.balance" },
  { id: "look", type: "group", rows: [{ id: "to-look", type: "needsYou", of: "money" }] },
  { id: "recent", type: "list", of: "bank.recent" },
  {
    id: "owed",
    type: "group",
    column: "side",
    title: "Owed",
    rows: [
      { id: "clients-owe", type: "figure", of: "owed.clients" },
      { id: "you-owe", type: "figure", of: "owed.you" },
    ],
  },
  {
    id: "month-and-next",
    type: "group",
    column: "side",
    title: "This month and next",
    rows: [
      { id: "month", type: "figure", of: "month" },
      { id: "next-days", type: "figure", of: "outlook.next30" },
    ],
  },
  {
    id: "more",
    type: "group",
    column: "side",
    rows: [{ id: "more-row", type: "link", opens: "more" }],
  },
];

const viewOf = (
  blocks: ReadonlyArray<unknown>,
  data: Partial<KinSpaceView["data"]> = {},
): KinSpaceView => ({
  definition: {
    space: "money",
    rev: 3,
    changedAt: null,
    body: decodeBody({ name: "Money", blocks }),
  },
  data: { summary, cash, lists: { lists } as never, invoicesOn: true, ...data },
});
const ids = (parts: ReadonlyArray<KinSpacePart>) => parts.map((part) => part.id);
const ready = (view: KinSpaceView, facts = 0) => {
  const screen = kinSpaceScreen(view, { now, facts, home: "INR" });
  if (screen.state !== "ready") throw new Error("refused");
  return screen;
};

describe("kinSpaceScreen", () => {
  it("lays the preset out as the hand-built home: bank and recent left, owed and more right", () => {
    const screen = ready(viewOf(PRESET));
    // Recent has no bank lines and there is nothing to look at, so neither is drawn.
    expect(ids(screen.main)).toEqual(["bank"]);
    expect(ids(screen.side)).toEqual(["owed", "month-and-next", "more"]);
    const owed = screen.side[0];
    expect(owed).toMatchObject({
      kind: "rows",
      title: "Owed",
      rows: [{ label: "Clients owe you", line: "1 invoice", late: "₹47,200 overdue" }],
    });
    // The outlook was not sent to this viewer: its row is left out, the month stays.
    expect(screen.side[1]).toMatchObject({ rows: [{ id: "month" }] });
  });

  it("follows the definition: reordered, renamed and hidden, with no other change", () => {
    const [bank, look, recent, owed, monthAndNext, more] = PRESET;
    const changed = [
      { ...owed!, column: "main", title: "Owed either way" },
      { ...bank!, column: "side" },
      look,
      recent,
      { ...monthAndNext!, hidden: true },
      more,
    ];
    const screen = ready(viewOf(changed), 2);
    expect(ids(screen.main)).toEqual(["owed", "look"]);
    expect(ids(screen.side)).toEqual(["bank", "more"]);
    expect(screen.main[0]).toMatchObject({ title: "Owed either way" });
    expect(screen.main[1]).toMatchObject({
      rows: [{ label: "To look at", line: "2 things to look at" }],
    });
  });

  it("draws a block from a newer kit as a line to update for, never as something to press", () => {
    const screen = ready(
      viewOf([...PRESET, { id: "pay", type: "actions", verbs: ["recordPayment"] }]),
    );
    expect(screen.main.at(-1)).toEqual({
      kind: "unknown",
      id: "pay",
      text: "Update Avalon Flow to see this part.",
    });
  });

  it("is refused where the host refuses the figures, and draws no bank it wasn't sent", () => {
    const { summary: _summary, cash: _cash, ...rest } = viewOf(PRESET).data;
    expect(
      kinSpaceScreen({ ...viewOf(PRESET), data: rest }, { now, facts: 0, home: null }),
    ).toEqual({
      state: "refused",
    });
    const memberView = viewOf(PRESET, {});
    const { cash: _bank, ...noBank } = memberView.data;
    const screen = ready({ ...memberView, data: noBank });
    expect(ids(screen.main)).toEqual([]);
  });
});
