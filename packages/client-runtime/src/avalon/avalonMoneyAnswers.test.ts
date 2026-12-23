// oxlint-disable effecttsgo/global-date -- Fixtures build days relative to a fixed clock.
import {
  AvalonOrgId,
  AvalonPersonId,
  type AvalonCash,
  type AvalonOutlook,
  type AvalonMoneyBudget,
  type AvalonRecord,
  type AvalonRunway,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_OUTLOOK,
  AVALON_OUTLOOK_MORE,
  avalonBudgetDraftOf,
  avalonBudgetInput,
  avalonBudgetRemoval,
  avalonBudgetsSummary,
  avalonBudgetsView,
  avalonCashView,
  avalonLinesInput,
  avalonQuoteActions,
  avalonQuoteRow,
  avalonQuoteState,
  avalonQuotesSummary,
  avalonOutlookView,
  avalonRunwayText,
} from "./avalonMoneyAnswers.ts";
import { avalonRateDay } from "./avalonCurrency.ts";

const orgId = AvalonOrgId.make("org");
const now = new Date("2026-11-15T06:00:00.000Z");
const rates = { home: "INR", rates: [{ currency: "USD", rate: "84", asOf: "2026-11-01" }] };
const inr = (minor: number) => ({ minor, currency: "INR" });

describe("avalonQuoteState", () => {
  it("reads draft, sent, expired, accepted and declined from the quote's state and valid-until", () => {
    const at = (state: "open" | "waiting" | "done" | "dropped", dueAt: string | null) =>
      avalonQuoteState({ state, dueAt }, now);
    expect([
      at("open", null),
      at("waiting", "2026-11-20T18:29:59.999Z"),
      at("waiting", "2026-11-10T18:29:59.999Z"),
      at("waiting", null),
      at("done", "2026-11-10T18:29:59.999Z"),
      at("dropped", null),
    ]).toEqual(["draft", "sent", "expired", "sent", "accepted", "declined"]);
    // A quote nobody kept was sent by nobody: it reads Suggested, and says so before Draft.
    const quote = (state: "open" | "waiting", confirmed: boolean) =>
      avalonQuoteRow(
        {
          key: "QT-2",
          title: "Invented recall dashboard",
          list: "quotes",
          state,
          confirmed,
          dueAt: "2026-11-30T18:29:59.999Z",
        } as unknown as AvalonRecord,
        null,
        now,
      ).stateLabel;
    expect([quote("waiting", false), quote("open", false), quote("waiting", true)]).toEqual([
      "Suggested",
      "Suggested · Draft",
      "Sent",
    ]);
    // A sent quote counts its days left; a draft still names the day it would be valid until.
    const when = (state: "open" | "waiting") =>
      avalonQuoteRow(
        {
          key: "QT-2",
          title: "Invented",
          state,
          confirmed: true,
          dueAt: "2026-11-30T18:29:59.999Z",
        } as unknown as AvalonRecord,
        null,
        now,
      ).when;
    expect([when("waiting"), when("open")]).toEqual([
      "15 days left",
      expect.stringMatching(/^Valid until /),
    ]);
  });

  it("offers each way in with its way back", () => {
    expect(avalonQuoteActions("accepted", true)).toMatchObject({ unaccept: true, accept: false });
    expect(avalonQuoteActions("declined", true)).toMatchObject({
      undecline: true,
      makeInvoice: false,
      decline: false,
    });
    expect(avalonQuoteActions("draft", false).send).toBe(false);
    expect(avalonQuoteActions("accepted", true, true).makeInvoice).toBe(false);
    // Opened by its link while Invoices and quotes is off (or Money): no new invoice from it.
    const moneyOff = { rev: 2, sections: [{ id: "money", on: false }] };
    expect(avalonQuoteActions("accepted", true, false, moneyOff)).toMatchObject({
      makeInvoice: false,
      unaccept: true,
    });
  });
});

describe("avalonLinesInput", () => {
  const line = {
    description: "Design",
    sac: "998391",
    quantity: "5",
    unit: "days",
    rate: "20,000",
    taxRate: "",
  };
  it("takes SAC or HSN codes of 4 to 8 digits, and drops empty rows", () => {
    expect(
      avalonLinesInput([line, { ...line, description: "", sac: "", rate: "" }], "INR"),
    ).toEqual({
      ok: true,
      lines: [
        { description: "Design", sac: "998391", quantity: "5", unit: "days", rate: "₹20,000.00" },
      ],
    });
    expect(avalonLinesInput([{ ...line, sac: "" }], "INR")).toMatchObject({
      ok: true,
      lines: [{ sac: null }],
    });
    for (const sac of ["123", "123456789", "99A3"])
      expect(avalonLinesInput([{ ...line, sac }], "INR")).toEqual({
        ok: false,
        problem: "Line 1: a SAC or HSN code is 4 to 8 digits.",
      });
    expect(avalonLinesInput([], "INR")).toEqual({ ok: true, lines: null });
    const stored = [
      { ...line, taxRate: "0" },
      { ...line, taxRate: "5.00" },
    ];
    expect(avalonLinesInput(stored, "INR", { tax: false, keepStoredTax: true })).toMatchObject({
      lines: [{ taxRate: "0" }, { taxRate: "5.00" }],
    });
    const unregistered = avalonLinesInput(stored, "INR", { tax: false });
    expect(unregistered.ok && unregistered.lines?.map((one) => one.taxRate)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("refuses a zero quantity and a rate in another currency", () => {
    expect(avalonLinesInput([{ ...line, quantity: "0" }], "INR")).toMatchObject({ ok: false });
    expect(avalonLinesInput([{ ...line, rate: "$200" }], "INR")).toMatchObject({ ok: false });
  });
});

describe("avalonBudgets", () => {
  const budget = (
    budgetId: string,
    spent: number,
    limit: number,
    status: AvalonMoneyBudget["status"],
    currency = "INR",
  ): AvalonMoneyBudget => ({
    budgetId,
    category: "travel",
    project: null,
    limit: { minor: limit, currency },
    spent: { minor: spent, currency },
    expenses: 1,
    status,
  });

  it("puts over first, then near, each in its own currency with a foreign one's estimate", () => {
    const view = avalonBudgetsView(
      {
        month: "2026-11",
        budgets: [budget("a", 100, 10_000, "ok", "USD"), budget("b", 1_200_000, 1_000_000, "over")],
      },
      null,
      rates,
    );
    expect(view.map((one) => [one.id, one.standing, one.estimate])).toEqual([
      ["b", "₹2,000 over", null],
      ["a", "$99 left", "about ₹8,400"],
    ]);
    const euros = avalonBudgetsView(
      {
        month: "2026-11",
        budgets: [
          {
            ...budget("c", 30_000, 50_000, "ok", "USD"),
            notCounted: [{ currency: "EUR", spent: { minor: 76_800, currency: "EUR" } }],
            about: { total: { minor: 1_30_000_00, currency: "INR" }, rateDays: ["2026-11-12"] },
          },
        ],
      },
      null,
      null,
    );
    expect(euros.map((one) => [one.notCounted, one.about])).toEqual([
      [
        "+ €768 not counted in this USD budget",
        `About ₹1,30,000 in all · approximate, at the rate of a payment on ${avalonRateDay("2026-11-12")}`,
      ],
    ]);
    expect(view.map((one) => one.about)).toEqual([null, null]);
    // A project the host gives no name for is gone: never shown by its key.
    const nameless = { ...budget("d", -500, 100, "ok"), project: { key: "P-7", title: null } };
    expect(avalonBudgetsView({ month: "2026-11", budgets: [nameless] }, null, null)[0]?.label).toBe(
      "Travel in a removed project",
    );
    expect(avalonBudgetDraftOf(nameless).project).toBeNull();
    expect(avalonBudgetsView({ month: "2026-11", budgets: [nameless] }, null, null)[0]?.share).toBe(
      0,
    );
  });

  it("says in a line what is over or near, else that all are within their limits", () => {
    expect(avalonBudgetsSummary([{ status: "over" }, { status: "near" }, { status: "ok" }])).toBe(
      "1 over, 1 near the limit",
    );
    expect(avalonBudgetsSummary([{ status: "ok" }, { status: "ok" }])).toBe(
      "2 within their limits",
    );
    expect(avalonQuotesSummary([{ state: "sent" }, { state: "expired" }], 4)).toBe(
      "4 open, 1 expired",
    );
    expect(avalonQuotesSummary([], 0)).toBe("No open quotes");
  });

  it("needs a target and a limit, and removes by the same target and currency", () => {
    expect(
      avalonBudgetInput(orgId, { category: null, project: null, limit: "5k" }, "INR", "r"),
    ).toMatchObject({ ok: false });
    expect(
      avalonBudgetInput(orgId, { category: "travel", project: null, limit: "$200" }, "INR", "r"),
    ).toMatchObject({ ok: true, input: { currency: "USD", limitMinor: 20_000 } });
    expect(avalonBudgetRemoval(orgId, budget("a", 0, 100, "ok", "USD"), "r")).toMatchObject({
      currency: "USD",
      limitMinor: null,
    });
  });
});

describe("avalonCashView", () => {
  it("keeps each currency apart and says when two accounts can't be told apart", () => {
    const cash: AvalonCash = {
      asOf: "2026-11-15T06:00:00.000Z",
      today: "2026-11-15",
      timeZone: "Asia/Kolkata",
      known: true,
      accounts: [
        {
          label: "Invented Bank Account ••1111",
          kind: "account",
          balance: inr(50_000_00),
          on: "2026-10-31",
          ageDays: 15,
          stale: true,
          check: "adds_up",
          cannotTellApart: true,
          newerRead: null,
        },
        {
          label: "Invented Bank Account ••2222",
          kind: "account",
          balance: { minor: 1_000_00, currency: "USD" },
          on: "2026-11-10",
          ageDays: 5,
          stale: false,
          check: "adds_up",
          cannotTellApart: false,
          newerRead: {
            balance: { minor: 900_00, currency: "USD" },
            on: "2026-11-14",
            standing: "not yet confirmed",
          },
        },
      ],
      notOfRecord: [],
      byCurrency: [
        {
          currency: "INR",
          accounts: 2,
          total: null,
          since: "2026-10-31",
          sameDay: true,
          stale: true,
          receivedSince: inr(0),
          spentSince: inr(0),
          estimate: null,
        },
        {
          currency: "USD",
          accounts: 1,
          total: { minor: 1_000_00, currency: "USD" },
          since: "2026-11-10",
          sameDay: true,
          stale: false,
          receivedSince: { minor: 0, currency: "USD" },
          spentSince: { minor: 50_00, currency: "USD" },
          estimate: { minor: 950_00, currency: "USD" },
        },
      ],
    };
    const view = avalonCashView(cash, rates, now);
    expect(view.accounts[0]!.notes[0]).toContain("can't tell this apart");
    expect(view.accounts[1]!.notes[0]).toContain("not yet confirmed");
    expect(view.accounts.map((one) => one.flag).slice(0, 2)).toEqual([
      "Looks like another account",
      "Newer statement to confirm",
    ]);
    expect(view.accounts[1]!.estimate).toBe("about ₹84,000");
    expect(view.currencies.map((one) => [one.currency, one.total, one.estimate])).toEqual([
      ["INR", null, null],
      ["USD", "$1,000.00", "$950"],
    ]);
    // How far Avalon sees the bank, quietly; an older host says nothing, and with no balance at all
    // Money's own line already says no statement is confirmed.
    expect(view.bank).toBeNull();
    const bank = (known: boolean, through: string | null) =>
      avalonCashView({ ...cash, known, bankKnown: { through } }, rates, now).bank;
    expect(bank(true, "2026-10-31")).toBe("Bank known to Oct 31");
    expect(bank(true, null)).toBe("Avalon Flow can't see the bank yet: upload a statement");
    expect(bank(false, null)).toBeNull();
  });
});

describe("avalonCashView with bank alerts", () => {
  it("shows a newer alert's Avl bal as the balance, says it is one, and lists alert-only accounts", () => {
    const statement = {
      label: "HDFC Bank Account ••4821",
      kind: "account" as const,
      balance: inr(4_00_000_00),
      on: "2026-10-31",
      ageDays: 15,
      stale: true,
      check: "adds_up" as const,
      cannotTellApart: false,
      newerRead: null,
    };
    const cash: AvalonCash = {
      asOf: "2026-11-15T06:00:00.000Z",
      today: "2026-11-15",
      timeZone: "Asia/Kolkata",
      known: true,
      accounts: [
        { ...statement, alert: { balance: inr(4_10_250_50), at: "2026-11-14T08:35:09.000Z" } },
      ],
      notOfRecord: [],
      byCurrency: [],
      alertAccounts: [
        {
          label: "HDFC Bank ••9001",
          alert: { balance: inr(12_000_00), at: "2026-11-13T04:00:00.000Z" },
        },
      ],
    };
    const view = avalonCashView(cash, rates, now);
    expect(view.accounts.map((one) => [one.label, one.amount, one.flag, one.stale])).toEqual([
      ["HDFC Bank Account ••4821", "₹4,10,250.50", "From a bank alert", false],
      ["HDFC Bank ••9001", "₹12,000.00", "From a bank alert", false],
    ]);
    expect(view.accounts[0]!.when).not.toContain("bank alert");
    expect(view.accounts[0]!.notes).toEqual([
      "This is the available balance in the newest bank alert mail, not a confirmed statement. The last confirmed statement closed at ₹4,00,000.00 (Sat, Oct 31).",
    ]);
    // With no confirmed statement at all, an alert's balance is still a balance to show.
    expect(avalonCashView({ ...cash, known: false, accounts: [] }, rates, now).known).toBe(true);
    expect(avalonCashView({ ...cash, accounts: [statement] }, rates, now).accounts[0]!.amount).toBe(
      "₹4,00,000.00",
    );
  });
});

describe("avalonRunwayText", () => {
  const runway: AvalonRunway = {
    currency: "INR",
    months: [],
    averageNet: inr(-100),
    balance: { money: inr(1_000), oldest: "2026-11-01", stale: false },
    withheld: false,
    enoughHistory: true,
    historySince: "2026-07-01",
    runwayTenths: 45,
  };
  it("gives months only with three full months of history", () => {
    expect(avalonRunwayText(runway)).toBe(AVALON_OUTLOOK.runwayMonths(45, "INR"));
    expect(
      avalonRunwayText({ ...runway, runwayTenths: null, enoughHistory: false, historySince: null }),
    ).toBe("Runway needs three full months of history.");
  });
});

describe("avalonOutlookView", () => {
  it("lists every partner balance under the figure it counts in, never one against another", () => {
    const partner = (id: string, name: string, owed: AvalonOutlook["expectedOut"]) => ({
      personId: AvalonPersonId.make(id),
      name,
      address: null,
      owed,
      expenses: 2,
      oldest: "2026-10-02",
    });
    const view = avalonOutlookView(
      {
        today: "2026-11-15",
        days: 30,
        through: "2026-12-14",
        expectedIn: [inr(3_000)],
        expectedOut: [inr(10_000)],
        net: [inr(-7_000)],
        comingIn: [],
        moreComingIn: 0,
        goingOut: [],
        moreGoingOut: 0,
        pastDueOut: [],
        overdueIn: [],
        owedToPartners: [
          partner("meera", "Meera Rao", [inr(10_000)]),
          partner("zoya", "Zoya Sheikh", [inr(-3_000)]),
        ],
        incomplete: [],
        runway: [],
      },
      rates,
      now,
    );
    expect([
      view.goingOut,
      view.outgoing.map((row) => [row.title, row.amount, row.key]),
      view.comingIn,
      view.incoming.map((row) => [row.title, row.amount, row.key]),
      view.partners,
      view.overdue,
    ]).toEqual([
      ["₹100"],
      [["Owed back to Meera Rao", "₹100", null]],
      ["₹30"],
      [["Refunds Zoya Sheikh holds, coming back", "₹30", null]],
      [],
      null,
    ]);
  });

  it("shows the full excluded overdue count past 20, links to 1 or many overdue invoices, and preserves totals and old hosts", () => {
    const overdueItem = (index: number) => ({
      key: `INV-${index + 1}` as AvalonOutlook["overdueIn"][number]["key"],
      title: `Invented overdue ${index + 1}`,
      list: "Invoices",
      on: "2026-10-01",
      money: inr(10_000),
      repeats: false,
    });
    const base: AvalonOutlook = {
      today: "2026-11-15",
      days: 30,
      through: "2026-12-14",
      expectedIn: [inr(320_000)],
      expectedOut: [],
      net: [inr(320_000)],
      comingIn: [
        {
          key: "INV-99" as AvalonOutlook["comingIn"][number]["key"],
          title: "Future invoice",
          list: "Invoices",
          on: "2026-12-01",
          money: inr(320_000),
          repeats: false,
        },
      ],
      moreComingIn: 0,
      goingOut: [],
      moreGoingOut: 0,
      pastDueOut: [],
      overdueIn: [],
      incomplete: [],
      runway: [],
    };
    const single = avalonOutlookView({ ...base, overdueIn: [overdueItem(0)] }, rates, now);
    expect(single.overdue).toEqual({
      count: 1,
      note: "1 overdue invoice isn't counted as coming in.",
      action: "Open overdue invoice",
      open: { _tag: "record", key: "INV-1" },
    });
    expect(single.notes).toEqual([]);
    expect(single.comingIn).toEqual(["₹3,200"]);

    const preview20 = Array.from({ length: 20 }, (_, i) => overdueItem(i));
    const twentyOne = avalonOutlookView(
      { ...base, overdueIn: preview20, moreOverdueIn: 1 },
      rates,
      now,
    );
    expect(twentyOne.overdue).toEqual({
      count: 21,
      note: "21 overdue invoices aren't counted as coming in.",
      action: "See overdue invoices",
      open: { _tag: "list", list: AVALON_OUTLOOK_MORE.overdue },
    });

    const fiftyOne = avalonOutlookView(
      { ...base, overdueIn: preview20, moreOverdueIn: 31 },
      rates,
      now,
    );
    expect(fiftyOne.overdue).toEqual({
      count: 51,
      note: "51 overdue invoices aren't counted as coming in.",
      action: "See overdue invoices",
      open: { _tag: "list", list: AVALON_OUTLOOK_MORE.overdue },
    });
    expect(fiftyOne.comingIn).toEqual(["₹3,200"]);
    expect(fiftyOne.net).toEqual(["₹3,200"]);

    // Older hosts omit `moreOverdueIn`: keep the preview count and list link without failing.
    const oldHost = avalonOutlookView({ ...base, overdueIn: preview20 }, rates, now);
    expect(oldHost.overdue).toEqual({
      count: 20,
      note: "20 overdue invoices aren't counted as coming in.",
      action: "See overdue invoices",
      open: { _tag: "list", list: AVALON_OUTLOOK_MORE.overdue },
    });
  });
});
