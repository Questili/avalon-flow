import {
  formatAvalonMoney,
  AVALON_CURRENCY_CODES,
  AvalonAgentId,
  AvalonChatError,
  AvalonListId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  type AvalonListDefinition,
  type AvalonRecord,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { mSource, type M, type Msg } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonListMissing,
  AVALON_LIST_DEFAULT_FILTER,
  AVALON_LISTS,
  avalonFieldText,
  avalonListColumns,
  avalonListOffersClients,
  avalonListWatches,
  avalonListRemindChoices,
  avalonListCheckWords,
  avalonListCheckDraftOf,
  avalonListCheckInput,
  avalonListEditDraftOf,
  avalonListCanOpenToTeam,
  avalonListOffersArchiveOrRestore,
  avalonEntryWhoSees,
  avalonListEditInput,
  avalonAmountAsking,
  avalonAmountCheck,
  avalonAmountConfirmed,
  avalonAmountSlipLine,
  avalonFieldCheck,
  avalonListEntryView,
  avalonRowPayable,
  avalonEntryPrivateLine,
  avalonListFilterParam,
  avalonListHeader,
  avalonListFilterCleared,
  avalonListFilterLabel,
  avalonListNarrowings,
  avalonMoneyDraft,
  avalonParseMoney,
  avalonPrincipalValue,
  avalonListChips,
  avalonListQuery,
  avalonListRow,
  avalonSuggestionKeep,
  avalonMoneyText,
  avalonPaymentCheck,
  avalonPeriodLabel,
  avalonTotalsText,
  type AvalonListContext,
  type AvalonListFieldView,
  avalonListStateLabel,
} from "./avalonLists.ts";
import { avalonListEntryControls } from "./avalonListEntryControls.ts";
import { formatAvalonChartValue } from "./avalonChart.ts";

// Invented lists, people and amounts only.
const orgId = AvalonOrgId.make("org");
// oxlint-disable-next-line effecttsgo/global-date -- fixed calendar input, independent of the test clock.
const now = new Date("2026-11-12T10:00:00+05:30");
const context: AvalonListContext = {
  names: {
    people: new Map([["owner", "Asha"]]),
    agents: new Map([["fin", "Finance"]]),
    me: null,
    zone: "Asia/Kolkata",
  },
  refs: new Map([["rec-acme", { key: "C-1", title: "Acme Foods" }]]),
  now,
};

const list = (patch: Partial<AvalonListDefinition>): AvalonListDefinition => ({
  list: AvalonListId.make("equipment"),
  name: "Equipment" as AvalonListDefinition["name"],
  prefix: "EQ",
  builtIn: false,
  states: ["open", "done", "dropped"],
  stateLabels: { open: "In use" as never, done: "Returned" as never },
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  amount: false,
  currency: "INR",
  archivedAt: null,
  rev: 3,
  open: 2,
  ...patch,
});

const record = (patch: Partial<AvalonRecord>): AvalonRecord => ({
  recordId: AvalonRecordId.make("rec-1"),
  orgId,
  key: "EQ-1",
  title: "Standing desk" as AvalonRecord["title"],
  state: "open",
  waitingOn: null,
  owner: { _tag: "person", personId: "owner" as never },
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  closedAt: null,
  list: AvalonListId.make("equipment"),
  ...patch,
});

describe("money", () => {
  it("groups rupees in lakh and crore, keeps other currencies in thousands, and never mixes", () => {
    expect(avalonMoneyText({ minor: 42_000_030, currency: "INR" })).toBe("₹4,20,000.30");
    expect(avalonMoneyText({ minor: 1_25_00_000_00, currency: "INR" })).toBe("₹1,25,00,000");
    expect(avalonMoneyText({ minor: 1_25_00_000_00, currency: "INR" }, true)).toBe(
      "₹1,25,00,000.00",
    );
    expect(avalonMoneyText({ minor: 123_456_789, currency: "USD" })).toBe("$1,234,567.89");
    expect(
      avalonTotalsText([
        { minor: 42_000_000, currency: "INR" },
        { minor: 1_300, currency: "USD" },
      ]),
    ).toBe("₹4,20,000 and $13");
    expect(avalonTotalsText([])).toBe("Nothing");
  });

  // The apps read PKR, IDR and HUF with two decimals the server never wrote: 1,500 PKR was "PKR\u00a015".
  it("shows every currency's amount as the server and documents do", () => {
    for (const code of AVALON_CURRENCY_CODES)
      for (const minor of [1_500, 123_456]) {
        expect([code, avalonMoneyText({ minor, currency: code }, true)]).toEqual([
          code,
          formatAvalonMoney(minor, code, { cents: "always" }),
        ]);
        expect([code, formatAvalonChartValue({ kind: "money", currency: code }, minor)]).toEqual([
          code,
          formatAvalonMoney(minor, code),
        ]);
      }
    expect(avalonMoneyText({ minor: 1_500, currency: "PKR" })).toBe("PKR\u00a01,500");
    expect(avalonParseMoney("1,500", "PKR")).toEqual({ minor: 1_500, currency: "PKR" });
  });

  it("reads a typed amount into whole minor units, or refuses it", () => {
    expect(avalonParseMoney("40,000", "INR")).toEqual({ minor: 4_000_000, currency: "INR" });
    expect(avalonParseMoney("₹ 1,00,000.5", "INR")).toEqual({ minor: 10_000_050, currency: "INR" });
    expect(avalonParseMoney("0.1", "INR")).toEqual({ minor: 10, currency: "INR" });
    expect(avalonParseMoney("1200", "JPY")).toEqual({ minor: 1200, currency: "JPY" });
    expect(avalonParseMoney("4.2 lakh", "INR")).toEqual({ minor: 42_000_000, currency: "INR" });
    for (const wrong of ["", "0", "12.345", "-5", "1.5"])
      expect(avalonParseMoney(wrong, wrong === "1.5" ? "JPY" : "INR")).toBeNull();
  });

  // A rough figure as a person says it in talks reads in the home currency, or the one named.
  it.each([
    ["90k", "INR", 9_000_000, "INR"],
    ["90K", "USD", 9_000_000, "USD"],
    ["1.2m", "USD", 120_000_000, "USD"],
    ["9 lakh", "USD", 90_000_000, "USD"],
    ["9L", "INR", 90_000_000, "INR"],
    ["1.5 cr", "INR", 1_500_000_000, "INR"],
    ["1.5 crore", "INR", 1_500_000_000, "INR"],
    ["~90k", "INR", 9_000_000, "INR"],
    ["about 90k", "INR", 9_000_000, "INR"],
    ["90,000", "INR", 9_000_000, "INR"],
    ["₹90k", "USD", 9_000_000, "INR"],
    ["~ $1.2M", "INR", 120_000_000, "USD"],
    ["around EUR 90k", "INR", 9_000_000, "EUR"],
    ["about Rs 9 lakh", "USD", 90_000_000, "INR"],
  ] as const)("reads %s as an amount", (text, home, minor, currency) => {
    expect(avalonParseMoney(text, home)).toEqual({ minor, currency });
  });
  it.each(["k", "90kk", "nine", "-90k", "0", "about", "~", "0k"])("refuses %s", (text) => {
    expect(avalonParseMoney(text, "INR")).toBeNull();
  });

  it("refuses a payment over what is owed", () => {
    const left = { minor: 6_000_000, currency: "INR" };
    expect(avalonPaymentCheck({ amount: "60,000", paidOn: "2026-11-12", note: "" }, left)).toEqual({
      ok: true,
      amount: left,
    });
    expect(
      avalonPaymentCheck({ amount: "60,000.01", paidOn: "2026-11-12", note: "" }, left),
    ).toEqual({
      ok: false,
      problem: "That's more than the ₹60,000.00 still owed.",
    });
    // On an invoice that owes nothing (a numbered Draft), the same limit, not called owed.
    expect(
      avalonPaymentCheck({ amount: "60,000.01", paidOn: "2026-11-12", note: "" }, left, false),
    ).toEqual({ ok: false, problem: "That's more than the ₹60,000.00 left on this invoice." });
    // TDS counts towards what is owed, and alone it may settle the rest.
    const day = { paidOn: "2026-11-12", note: "" };
    expect(avalonPaymentCheck({ ...day, amount: "54,000", tds: "6,000" }, left)).toEqual({
      ok: true,
      amount: { minor: 5_400_000, currency: "INR" },
      tds: { minor: 600_000, currency: "INR" },
    });
    expect(avalonPaymentCheck({ ...day, amount: "", tds: "6,000" }, left)).toMatchObject({
      ok: true,
      amount: { minor: 0 },
    });
    expect(avalonPaymentCheck({ ...day, amount: "55,000", tds: "6,000" }, left).ok).toBe(false);
  });
});

describe("a private entry", () => {
  it("says whose it is to every owner-level reader but its own person", () => {
    const rhea = AvalonPersonId.make("p-rhea");
    const meera = AvalonPersonId.make("p-meera");
    const names = new Map([[rhea, "Rhea Kapoor"]]);
    const rheas = { _tag: "person", personId: rhea } as const;
    expect(avalonEntryPrivateLine(rheas, { people: names, me: rhea })).toBe("Private.");
    expect(avalonEntryPrivateLine(rheas, { people: names, me: meera })).toBe(
      "Private to Rhea Kapoor.",
    );
    // Nobody's own, or a name not known here: no name, never "you".
    const agent = { _tag: "agent", agentId: AvalonAgentId.make("lead-finance") } as const;
    expect(avalonEntryPrivateLine(agent, { people: names, me: meera })).toBe("Private.");
    expect(
      avalonEntryPrivateLine({ _tag: "person", personId: meera }, { people: names, me: rhea }),
    ).toBe("Private.");
    // Before the host says who is reading: no name, and still never "you".
    expect(avalonEntryPrivateLine(rheas, { people: names, me: null })).toBe("Private.");
  });
});

describe("a list by its definition", () => {
  it("names whole months and financial years, and asks the host for exactly that", () => {
    expect(avalonPeriodLabel({ from: "2026-02-01", to: "2026-02-28" })).toBe("February 2026");
    expect(avalonPeriodLabel({ from: "2026-04-01", to: "2027-03-31" })).toBe("FY 2026–27");
    expect(
      avalonListQuery(orgId, AvalonListId.make("expenses"), {
        ...AVALON_LIST_DEFAULT_FILTER,
        show: "done",
        category: "travel",
        period: { from: "2026-11-01", to: "2026-11-30" },
        party: { key: "C-1", title: "Acme Foods" },
        groupBy: "month",
        text: "  cab ",
      }),
    ).toEqual({
      orgId,
      list: "expenses",
      states: ["done"],
      listCategory: "travel",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-30",
      party: "C-1",
      text: "cab",
      totalsBy: "month",
    });
  });

  it("totals every match per currency and narrows to a group, with the way back", () => {
    const expenses = list({
      amount: true,
      categories: ["travel" as never],
      dateLabel: "Date" as never,
    });
    const filter = { ...AVALON_LIST_DEFAULT_FILTER, groupBy: "month" as const };
    const totals = {
      total: [
        { minor: 42_000_030, currency: "INR" },
        { minor: 1_300, currency: "USD" },
      ],
      groups: [
        { group: "2026-10", count: 2, total: [{ minor: 30, currency: "INR" }] },
        { group: "2026-11", count: 1, total: [{ minor: 42_000_000, currency: "INR" }] },
      ],
    };
    const header = avalonListHeader(expenses, filter, totals, 3);
    expect(header.totals).toEqual(["₹4,20,000.30", "$13"]);
    expect(header.groups.map((group) => [group.label, group.count, group.totals])).toEqual([
      ["November 2026", "1 entry", ["₹4,20,000"]],
      ["October 2026", "2 entries", ["₹0.30"]],
    ]);
    const narrowed = header.groups[0]!.narrowed!;
    expect(narrowed.period).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(avalonListHeader(expenses, narrowed, totals, 1).groups[0]!.narrowed!.period).toBeNull();
    // A financial year's group runs from the company's first month: April where the host doesn't say.
    const byYear = { ...AVALON_LIST_DEFAULT_FILTER, groupBy: "financialYear" as const };
    const years = {
      total: totals.total,
      groups: [{ group: "FY2026-27", count: 3, total: totals.total }],
    };
    const yearOf = (startMonth?: number) =>
      avalonListHeader(expenses, byYear, years, 3, startMonth).groups[0]!.narrowed!.period!;
    expect(yearOf()).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(yearOf(4)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(yearOf(7)).toEqual({ from: "2026-07-01", to: "2027-06-30" });
    expect(avalonListFilterLabel(expenses, { ...byYear, period: yearOf(7) })).toBe("FY 2026–27");
  });

  it("draws any list's own fields by type, in rows, columns and the entry", () => {
    const def = list({
      fields: [
        {
          key: "condition",
          label: "Condition" as never,
          type: "choice",
          choices: ["New" as never],
          sensitive: false,
        },
        { key: "heldBy", label: "Held by" as never, type: "person", sensitive: false },
        { key: "boughtFrom", label: "Bought from" as never, type: "link", sensitive: false },
        { key: "warranty", label: "Warranty until" as never, type: "date", sensitive: false },
        { key: "value", label: "Value" as never, type: "money", sensitive: true },
        { key: "photo", label: "Photo" as never, type: "file", sensitive: false },
        { key: "count", label: "Count" as never, type: "number", sensitive: false },
        { key: "checked", label: "Checked" as never, type: "yesno", sensitive: false },
        {
          key: "shelf",
          label: "Shelf" as never,
          type: "link",
          link: "list",
          linkList: "shelves",
          sensitive: false,
        },
        {
          key: "old",
          label: "Old tag" as never,
          type: "text",
          sensitive: false,
          retired: true,
        },
      ],
    });
    const fields = {
      condition: "New",
      heldBy: "agent:fin",
      boughtFrom: "rec-acme",
      warranty: "2027-03-31",
      value: { minor: 4_500_000, currency: "INR" },
      photo: ["att-1"],
      count: "42",
      checked: "no",
      shelf: "rec-acme",
    };
    const row = avalonListRow(record({ fields }), def, context);
    // Like its Client column, its Client filter shows only where an entry has a client.
    const party = { recordId: "rec-acme", key: "C-1", title: "Acme" } as never;
    expect([
      avalonListOffersClients([record({})], AVALON_LIST_DEFAULT_FILTER),
      avalonListOffersClients([record({}), record({ party })], AVALON_LIST_DEFAULT_FILTER),
      avalonListOffersClients([], { ...AVALON_LIST_DEFAULT_FILTER, noParty: true }),
    ]).toEqual([false, true, true]);
    expect(avalonListColumns(def, [record({})]).map((column) => column.label)).toEqual([
      "Entry",
      "Status",
      "Condition",
      "Held by",
      "Bought from",
      "Warranty until",
      "Value",
      "Photo",
      "Count",
      "Checked",
      "Shelf",
    ]);
    expect(row.cells).toMatchObject({
      state: "In use",
      "field:condition": "New",
      "field:heldBy": "Finance",
      "field:boughtFrom": "Acme Foods",
      "field:value": "₹45,000.00",
      "field:photo": "1 file",
      "field:count": "42",
      "field:checked": "No",
      "field:shelf": "rec-acme",
    });
    expect(row.cells["field:warranty"]).toContain("2027");
    expect(row.amount).toBeNull();
    const detail = {
      ...record({ fields }),
      notes: "",
      source: { chatId: null, messageId: null },
      assignedBy: null,
      assignedAt: null,
      createdBy: { _tag: "system" },
      links: [],
      changes: [],
      files: [
        {
          attachmentId: "att-1",
          name: "desk.jpg",
          mimeType: "image/jpeg",
          chatId: "chat",
          messageId: "msg",
        },
      ],
    } as unknown as AvalonRecordDetail;
    const entry = avalonListEntryView(detail, def, context);
    // The retired field holds nothing here, so it isn't shown; the photo opens from its field.
    expect(entry.fields.map((field) => field.key)).not.toContain("old");
    expect(entry.fields.find((field) => field.key === "photo")?.files).toHaveLength(1);
    expect(entry.fields.find((field) => field.key === "boughtFrom")?.opens).toEqual({
      list: "clients",
      key: "C-1",
    });
    expect(entry.fields.slice(-3)).toMatchObject([
      { key: "count", type: "number", text: "42", draft: "42", link: null, opens: null },
      { key: "checked", type: "yesno", text: "No", value: "no", link: null, opens: null },
      { key: "shelf", type: "text", text: "rec-acme", link: null, opens: null },
    ]);
    expect([entry.finish?.label, entry.finish?.pays, entry.balance]).toEqual([
      "Mark returned",
      null,
      null,
    ]);
    expect(avalonFieldText({ type: "link" }, "rec-gone", context)).toBeNull();
  });

  it("says what Avalon watches on a list: its check and the day it reminds on", () => {
    const fields = [
      { key: "onHand", label: "On hand" as never, type: "number" as const, sensitive: false },
      {
        key: "reorder",
        label: "Reorder point" as never,
        type: "number" as const,
        sensitive: false,
      },
      { key: "bookedFor", label: "Booked for" as never, type: "date" as const, sensitive: false },
    ];
    expect(
      avalonListWatches({
        fields,
        check: { field: "onHand", below: "reorder" },
        remindOn: "bookedFor",
      }),
    ).toEqual([
      "Avalon Flow warns when On hand is below Reorder point",
      "Avalon Flow reminds on Booked for",
    ]);
    expect(
      avalonListWatches({
        fields,
        check: { field: "onHand", above: 500 },
        remindOn: "date",
        dateLabel: "Booking date" as never,
      }),
    ).toEqual([
      "Avalon Flow warns when On hand is above 500",
      "Avalon Flow reminds on Booking date",
    ]);
    // An older host sends neither: nothing is watched as far as this screen can say.
    expect(avalonListWatches({ fields })).toEqual([]);

    // The owner level's Remind on: the due day (always watched, so it is what nothing stored
    // means), its own date, then each live date field.
    const retired = {
      ...fields[2]!,
      key: "oldDay",
      label: "Old day" as never,
      retired: true as const,
    };
    const remind = avalonListRemindChoices({
      fields: [...fields, retired],
      remindOn: "bookedFor",
      dueLabel: "Check-out" as never,
      dateLabel: "Booking date" as never,
    });
    expect(remind.choices.map((one) => [one.label, one.remindOn])).toEqual([
      ["Check-out", null],
      ["Booking date", "date"],
      ["Booked for", "bookedFor"],
    ]);
    expect(remind.choices.find((one) => one.id === remind.current)?.label).toBe("Booked for");
    const unset = avalonListRemindChoices({ fields });
    expect(unset.choices.map((one) => one.label)).toEqual(["Due date", "Its date", "Booked for"]);
    expect(unset.choices.find((one) => one.id === unset.current)?.label).toBe("Due date");
    expect(avalonListRemindChoices({ fields, remindOn: "date" }).current).toBe(
      unset.choices[1]!.id,
    );

    // Warn when: the rule in words, a draft of it, and what a draft sends.
    expect(avalonListCheckWords({ fields, check: { field: "onHand", below: "reorder" } })).toBe(
      "On hand is below Reorder point",
    );
    expect(avalonListCheckWords({ fields })).toBeNull();
    const draft = avalonListCheckDraftOf({ fields, check: { field: "onHand", above: 500 } });
    expect(avalonListCheckInput(draft)).toEqual({
      ok: true,
      check: { field: "onHand", above: 500 },
    });
    expect(avalonListCheckInput({ ...draft, side: "below", other: "reorder" })).toEqual({
      ok: true,
      check: { field: "onHand", below: "reorder" },
    });
    expect(avalonListCheckInput({ ...draft, number: "lots" }).ok).toBe(false);
    expect(avalonListCheckDraftOf({ fields }).field).toBe("onHand");
  });

  it("finishes a part-paid entry by receiving exactly what is left", () => {
    const invoices = list({ amount: true, stateLabels: { done: "Paid" as never } });
    const detail = {
      ...record({
        state: "waiting",
        amount: { minor: 10_000_000, currency: "INR" },
        balance: { minor: 6_000_000, currency: "INR" },
      }),
      notes: "",
      links: [],
      changes: [],
      payments: [
        {
          paymentId: "p1",
          amount: { minor: 4_000_000, currency: "INR" },
          paidOn: "2026-11-05",
          note: " ",
          recordedAt: "2026-11-05T00:00:00.000Z",
          voidedAt: null,
        },
      ],
    } as unknown as AvalonRecordDetail;
    const entry = avalonListEntryView(detail, invoices, context);
    expect(entry.finish).toEqual({
      label: "Mark paid",
      pays: { minor: 6_000_000, currency: "INR" },
    });
    expect([entry.balance?.leftText, entry.balance?.receivedText]).toEqual([
      "₹60,000.00",
      "₹40,000.00",
    ]);
    expect(entry.payments[0]).toMatchObject({ amount: "₹40,000.00", note: null, voided: false });
    expect(avalonListRow(detail, invoices, context).owed).toBe("₹60,000 still owed");
    // An Invoices draft nothing came in on leaves Left empty, and Mark paid still pays its amount;
    // issued or paid, Left is as it was, and another list's open entry owes as before.
    const amount = { minor: 10_000_000, currency: "INR" };
    const billed = { ...detail, list: AvalonListId.make("invoices"), payments: [] };
    const drafted = { ...billed, state: "open" as const, balance: amount };
    expect(avalonListRow(drafted, invoices, context).cells.owed).toBeUndefined();
    expect(avalonListEntryView(drafted, invoices, context).finish?.pays).toEqual(amount);
    // A list of nothing but such drafts has no Left column; one issued invoice brings it back.
    const columnIds = (rows: ReadonlyArray<AvalonRecord>) =>
      avalonListColumns(invoices, rows).map((column) => column.id);
    expect(columnIds([drafted])).not.toContain("owed");
    expect(columnIds([drafted, billed])).toContain("owed");
    expect(avalonListRow(billed, invoices, context).cells.owed).toBe("₹60,000.00");
    expect(
      avalonListRow(
        { ...billed, state: "done", balance: { minor: 0, currency: "INR" } },
        invoices,
        context,
      ).cells.owed,
    ).toBe("₹0.00");
    // A Draft with money in, and a Paid invoice with a balance left, owe nothing on the card and
    // in Money home: their row and column say nothing owed either.
    for (const state of ["open", "done"] as const) {
      const row = avalonListRow({ ...billed, state }, invoices, context);
      expect([state, row.cells.owed, row.owed]).toEqual([state, undefined, null]);
      expect(columnIds([{ ...billed, state }])).not.toContain("owed");
      // Record payment keeps its raw figure, and says it is left rather than owed.
      const balance = avalonListEntryView({ ...billed, state }, invoices, context).balance;
      expect([balance?.left, balance?.leftCaption]).toEqual([
        billed.balance,
        "₹60,000.00 left on this invoice",
      ]);
    }
    expect(avalonListEntryView(billed, invoices, context).balance?.leftCaption).toBe(
      "₹60,000.00 still owed",
    );
    expect(avalonListRow({ ...drafted, list: undefined }, invoices, context).cells.owed).toBe(
      "₹1,00,000.00",
    );
    // Named by its key until it is issued, then by its number.
    expect(avalonListRow(detail, invoices, context).line).toMatch(/^EQ-1 · /);
    // Its due day wraps as one piece, the state before it staying on the first line.
    const due = avalonListRow(
      { ...detail, dueAt: "2026-12-06", dueAllDay: true },
      invoices,
      context,
    );
    expect(due.line.split(" · ").at(-1)).toBe("Due\u00a0Sun,\u00a0Dec\u00a06");
    expect(due.accessibilityLabel).toContain("Due ");
    const numbered = { ...detail, fields: { number: "AM/26-27/004" } };
    expect(avalonListRow(numbered, invoices, context).line).toMatch(/^AM\/26-27\/004 · /);
    expect(avalonListEntryView(numbered, invoices, context).heading).toBe(
      "AM/26-27/004 · Equipment",
    );
    // A suggestion says so before its state, and is paid by nobody until it is kept; as a
    // deadline it is never overdue in a money list. Stored issued, it reads Suggested alone, and
    // its day is no issue day.
    const issued = list({
      list: AvalonListId.make("invoices"),
      amount: true,
      states: ["open", "waiting", "done", "dropped"],
      stateLabels: {
        open: "Draft" as never,
        waiting: "Issued" as never,
        done: "Paid" as never,
        dropped: "Void" as never,
      },
      dateLabel: "Issued" as never,
    });
    const suggested = {
      ...detail,
      list: "invoices",
      confirmed: false,
      late: true,
      dateAt: "2026-12-01T00:00:00.000Z",
    };
    expect(avalonListEntryView(suggested, issued, context)).toMatchObject({
      stateLabel: "Suggested",
      dateLabel: "Date",
      suggested: true,
      late: false,
      finish: null,
    });
    const row = avalonListRow(suggested, issued, context);
    expect([row.stateLabel, row.cells.state, row.suggested, row.late]).toEqual([
      "Suggested",
      "Suggested",
      true,
      false,
    ]);
    expect(row.line.split(" · ").filter((part) => part.startsWith("Suggested"))).toHaveLength(1);
    expect(row.line).not.toContain("Issued");
    expect(avalonListColumns(issued, [suggested]).find((one) => one.id === "date")?.label).toBe(
      "Date",
    );
    const draft = { ...suggested, state: "open" as const };
    expect(avalonListEntryView(draft, issued, context)).toMatchObject({
      stateLabel: "Suggested · Draft",
      dateLabel: "Date",
    });
    const paid = avalonListRow({ ...suggested, state: "done" }, issued, context);
    expect([paid.stateLabel, paid.suggested]).toEqual(["Suggested · Paid", true]);
    expect(avalonListRow({ ...suggested, state: "dropped" }, issued, context).suggested).toBe(
      false,
    );
    // Kept, it reads by its state and its day is the issue day again.
    const kept = { ...suggested, confirmed: true };
    expect(avalonListEntryView(kept, issued, context)).toMatchObject({
      stateLabel: "Issued",
      dateLabel: "Issued",
    });
    expect(avalonListColumns(issued, [kept]).find((one) => one.id === "date")?.label).toBe(
      "Issued",
    );
    // A kept draft hasn't gone out: its day is no issue day either.
    expect(avalonListEntryView({ ...kept, state: "open" }, issued, context)).toMatchObject({
      stateLabel: "Draft",
      dateLabel: "Date",
    });
    expect(
      avalonListColumns(issued, [{ ...kept, state: "open" }]).find((one) => one.id === "date")
        ?.label,
    ).toBe("Date");
    // A bill to pay is due on its day, as Money's To pay counts it: it has no paid day yet.
    const expenses = list({
      list: AvalonListId.make("expenses"),
      amount: true,
      states: ["open", "done", "dropped"],
      stateLabels: { open: "To pay" as never, done: "Paid" as never, dropped: "Void" as never },
      dueLabel: "Due" as never,
      dateLabel: "Paid on" as never,
    });
    const bill = { ...kept, list: "expenses", state: "open" as const, dueAt: null };
    expect(avalonListEntryView(bill, expenses, context)).toMatchObject({
      dateLabel: null,
      dueLabel: "Due",
      due: avalonListEntryView({ ...bill, state: "done" }, expenses, context).date,
    });
    expect(
      avalonListEntryView({ ...bill, dueAt: "2026-12-09T00:00:00.000Z" }, expenses, context).due,
    ).not.toBe(avalonListEntryView(bill, expenses, context).due);
    expect(avalonListEntryView({ ...bill, state: "done" }, expenses, context)).toMatchObject({
      dateLabel: "Paid on",
    });
    // Its page notes Money only where Money would count it, a draft that it is owed only once
    // issued, and offers Not needed only where it can drop it.
    expect(avalonSuggestionKeep(suggested, issued)).toEqual({
      note: "Not in any Money figure until you keep it.",
      declines: true,
    });
    expect(avalonSuggestionKeep(draft, issued).note).toBe(
      "Not in any Money figure until you keep it, and not owed until it's issued.",
    );
    expect(avalonSuggestionKeep({ list: "work" }, null)).toEqual({ note: null, declines: true });
    expect(avalonSuggestionKeep({ list: "leave" as never }, { states: ["open", "done"] })).toEqual({
      note: null,
      declines: false,
    });
    // Opened from a figure it asks for what the figure counts, and says so with a way back.
    const counted = { ...AVALON_LIST_DEFAULT_FILTER, show: "waiting" as const, kept: true };
    expect(avalonListQuery(orgId, "invoices" as never, counted)).toMatchObject({ kept: true });
    expect(avalonListNarrowings(counted)).toEqual([
      { id: "kept", label: "Counted in Money", cleared: { ...counted, kept: null } },
    ]);
    // Each status pill asks for that status alone and is the one selected; All asks for all.
    const cleared = { ...counted, kept: null };
    for (const [id, states] of [
      ["open", ["open"]],
      ["waiting", ["waiting"]],
      ["done", ["done"]],
      ["dropped", ["dropped"]],
      ["all", undefined],
    ] as const) {
      const picked = avalonListChips(issued, cleared).find((chip) => chip.id === id)!.filter;
      expect(avalonListQuery(orgId, issued.list, picked).states, id).toEqual(states);
      expect(
        avalonListChips(issued, picked)
          .filter((chip) => chip.selected)
          .map((chip) => chip.id),
        id,
      ).toEqual([id]);
    }

    // Avalon Flow's own words are read from the catalog; a company's own stay as it wrote them.
    const marked = ((message: string | Msg) => `«${mSource(message)}»`) as M;
    const plain = (labels: ReadonlyArray<string>) => labels.filter((label) => !label.includes("«"));
    const tasks = list({
      list: AvalonListId.make("work"),
      builtIn: true,
      states: ["open", "doing", "waiting", "done", "dropped"],
      stateLabels: {},
      dueLabel: "Due" as never,
    });
    // A template's word renamed, or the same words on a company's own list, stay as written.
    const renamed = {
      ...issued,
      stateLabels: { ...issued.stateLabels, waiting: "With the client" },
    };
    const ownWords = list({ stateLabels: issued.stateLabels, states: issued.states });
    expect(
      plain(
        [issued, tasks, list({}), renamed, ownWords].flatMap((def) =>
          avalonListChips(def as AvalonListDefinition, { ...cleared, late: true }, marked).map(
            (chip) => chip.label,
          ),
        ),
      ),
    ).toEqual(["In use", "Returned", "With the client", "Draft", "Issued", "Paid", "Void"]);
    const billing = list({
      ...issued,
      dueLabel: "Due" as never,
      categories: ["retainer" as never],
      fields: [
        { key: "number", label: "Invoice number" as never, type: "text", sensitive: false },
        { key: "tax", label: "Tax" as never, type: "money", sensitive: true },
        { key: "po", label: "Purchase order" as never, type: "text", sensitive: false },
      ],
      stateLabels: { ...issued.stateLabels, done: "Settled" as never },
    });
    const sheet = avalonListEntryView(
      { ...kept, dueAt: "2026-12-09T00:00:00.000Z" },
      billing,
      context,
      marked,
    );
    expect(
      plain([
        sheet.stateLabel,
        sheet.dateLabel!,
        sheet.dueLabel!,
        ...sheet.facts.map((fact) => fact.label),
        ...sheet.fields.map((field) => field.label),
        ...sheet.states.map((choice) => choice.label),
      ]),
    ).toEqual(["Purchase order", "Settled"]);
    expect(avalonListEntryView(draft, issued, context, marked).stateLabel).toBe(
      "«Suggested» · «Draft»",
    );
  });

  it("uses the host’s Archive decision for completed team lists without changing Restore or older hosts", () => {
    const done = list({ team: true, open: 0, canArchive: false });
    expect(avalonListOffersArchiveOrRestore(done, false)).toBe(false);
    expect(avalonListOffersArchiveOrRestore(done, true)).toBe(true);
    expect(
      avalonListOffersArchiveOrRestore({ ...done, archivedAt: now.toISOString() }, false),
    ).toBe(true);
    expect(avalonListOffersArchiveOrRestore(list({ open: 0, canArchive: true }), false)).toBe(true);
    expect(avalonListOffersArchiveOrRestore(list({ open: 0 }), false)).toBe(true);
    expect(avalonListOffersArchiveOrRestore(list({ open: 1 }), false)).toBe(false);
  });

  it("sends only the names that changed when a list is renamed", () => {
    const def = list({});
    const draft = avalonListEditDraftOf(def);
    expect(avalonListEditInput(orgId, def, draft)).toEqual({ ok: true, input: null });
    expect(
      avalonListEditInput(orgId, def, {
        ...draft,
        name: " Kit ",
        stateLabels: { ...draft.stateLabels, dropped: "Sold" },
      }),
    ).toEqual({
      ok: true,
      input: { orgId, list: "equipment", rev: 3, name: "Kit", stateLabels: { dropped: "Sold" } },
    });
    expect(
      avalonListEditInput(orgId, def, {
        ...draft,
        stateLabels: { ...draft.stateLabels, open: " " },
      }),
    ).toEqual({ ok: false, problem: "Every status needs a name." });
  });

  it("keeps team entry edits, money and state changes separate when access changes", () => {
    const team = list({
      team: true,
      teamSince: 0,
      amount: true,
      fields: [
        { key: "note", label: "Note", type: "text", sensitive: false },
        { key: "privateNote", label: "Private", type: "text", sensitive: true },
        { key: "price", label: "Price", type: "money", sensitive: false },
        { key: "file", label: "Photo", type: "file", sensitive: true },
        { key: "old", label: "Old tag", type: "text", sensitive: false, retired: true },
      ],
    });
    const can = {
      states: ["done"],
      edit: true,
      party: false,
      project: false,
      clearProject: false,
      give: false,
      takeBack: false,
      mark: false,
      unmark: false,
      share: false,
      confirm: false,
    } as const;
    const item: AvalonRecordDetail = {
      ...record({
        can,
        amount: { minor: 100, currency: "INR" },
        fields: { old: "Retired", privateNote: "Private" },
      }),
      notes: "",
      source: { chatId: null, messageId: null },
      assignedBy: null,
      assignedAt: null,
      createdBy: { _tag: "system" },
      links: [],
      changes: [],
    };
    const member = {
      access: "member",
      places: { money: false, docs: true, clients: false },
    } as const;
    const editable = (controls: ReturnType<typeof avalonListEntryControls>) =>
      controls.entry.fields.filter(controls.canEditField).map((field) => field.key);
    const money = avalonListEntryControls(
      item,
      team,
      context,
      { ...member, places: { ...member.places, money: true } },
      true,
    );
    expect(editable(money)).toEqual(["note", "privateNote", "price"]);
    expect(money.entry.amountEdit).not.toBeNull();
    expect(money.canChange).toBe(false);

    const limited = avalonListEntryControls(item, team, context, member, true);
    expect(limited.entry.fields.map((field) => field.key)).toEqual(["note", "old"]);
    expect(editable(limited)).toEqual(["note"]);
    expect(limited.entry.amount).toBeNull();
    expect(limited.entry.amountEdit).toBeNull();
    expect(limited.states.map((choice) => choice.state)).toEqual(["open", "done"]);
    const holder = { ...item, can: { ...can, states: ["dropped"] as const, edit: false } };
    const movesOnly = avalonListEntryControls(holder, team, context, member, true);
    expect(editable(movesOnly)).toEqual([]);
    expect(movesOnly.states.map((choice) => choice.state)).toEqual(["open", "dropped"]);
    for (const denied of [
      avalonListEntryControls(item, team, context, member, false),
      avalonListEntryControls(item, team, context, null, true),
      avalonListEntryControls(item, null, context, member, true),
      avalonListEntryControls(item, { ...team, team: false }, context, member, true),
      avalonListEntryControls({ ...item, can: undefined }, team, context, member, true),
    ]) {
      expect(editable(denied)).toEqual([]);
      expect(denied.states.some((choice) => !choice.current)).toBe(false);
    }
    const project = { recordId: AvalonRecordId.make("project"), key: "P-1", title: item.title };
    const onIt = avalonListEntryControls(
      { ...item, project },
      list({ ...team, team: false }),
      context,
      member,
      true,
    );
    expect(onIt.canDraft).toBe(true);
    expect(onIt.canChange).toBe(false);
    expect(onIt.states).toEqual([]);
    // Leading it is a label: without the host's word that they may edit it, nothing to draft.
    expect(
      avalonListEntryControls(
        { ...item, project, can: undefined },
        list({ ...team, team: false }),
        context,
        member,
        true,
      ).canDraft,
    ).toBe(false);
    const issued = avalonListEntryControls(
      {
        ...item,
        list: AvalonListId.make("credit_notes"),
        state: "waiting",
        can: { ...can, party: true },
      },
      list({ list: AvalonListId.make("credit_notes") }),
      context,
      { access: "owner" },
      true,
    );
    expect(issued).toMatchObject({ canDraft: false, canChange: false, states: [] });
    for (const access of ["owner", "co_owner"] as const) {
      const all = avalonListEntryControls(
        { ...item, can: { ...can, party: true } },
        team,
        context,
        { access },
        true,
      );
      expect(editable(all)).toEqual(["note", "privateNote", "price", "file"]);
      expect(all.states.map((choice) => choice.state)).toEqual(["open", "done"]);
      expect(all.canChange).toBe(true);
    }
  });

  it("says the whole team sees an entry its team list shows them, with no switch, as the host decides", () => {
    const opened = Date.parse("2026-10-01T00:00:00.000Z");
    const team = list({ team: true, teamSince: opened });
    const entry = record({});
    const owners =
      "Everyone on the team sees this. Amounts and private details stay hidden from anyone without Money.";
    const teammate = "Everyone on the team sees this.";
    // The owner and a co-owner are both owner level; a teammate is not.
    expect(avalonEntryWhoSees(entry, team, null, true)).toEqual({ line: owners });
    expect(avalonEntryWhoSees(entry, team, null, false)).toEqual({ line: teammate });
    for (const [item, def] of [
      [entry, list({})],
      [entry, null],
      [entry, list({ team: true })],
      [entry, list({ team: true, teamSince: opened, sensitive: true })],
      [entry, { ...team, list: AvalonListId.make("quotes") }],
      [record({ sensitive: true }), team],
      [record({ sensitiveInherited: true }), team],
      [record({ createdAt: "2026-09-30T23:59:59.000Z" }), team],
    ] as const) {
      expect(avalonEntryWhoSees(item, def, null, true)).toBeNull();
      expect(avalonEntryWhoSees(item, def, null, false)).toBeNull();
    }
    // A team list taking payments is in Money: the team sees it only while Money is on.
    const paid = list({ team: true, teamSince: opened, payments: true });
    const moneyOff = { rev: 1, sections: [{ id: "money", on: false }] } as never;
    expect(avalonEntryWhoSees(entry, paid, null, true)).toEqual({ line: owners });
    expect(avalonEntryWhoSees(entry, paid, moneyOff, true)).toBeNull();
    expect(avalonEntryWhoSees(entry, team, moneyOff, false)).toEqual({ line: teammate });
  });

  it("offers the team switch only on a company-made list, sensitive or not, and sends only a change", () => {
    const def = list({});
    expect(avalonListCanOpenToTeam(def)).toBe(true);
    // Sharing lifts a sensitive list's own label, so a private money list can be shared too.
    expect(avalonListCanOpenToTeam(list({ sensitive: true }))).toBe(true);
    for (const closed of [
      list({ builtIn: true }),
      list({ list: "quotes" as never }),
      list({ bankRegister: true }),
      list({ list: "bank_transactions" as never, name: "Prior ledger" as never }),
    ])
      expect(avalonListCanOpenToTeam(closed)).toBe(false);
    const draft = avalonListEditDraftOf(def);
    expect(draft.team).toBe(false);
    expect(avalonListEditInput(orgId, def, { ...draft, team: true })).toEqual({
      ok: true,
      input: { orgId, list: "equipment", rev: 3, team: true },
    });
    const open = list({ team: true });
    expect(avalonListCanOpenToTeam(open)).toBe(true);
    expect(avalonListEditInput(orgId, open, avalonListEditDraftOf(open))).toEqual({
      ok: true,
      input: null,
    });
    expect(
      avalonListEditInput(orgId, open, { ...avalonListEditDraftOf(open), team: false }),
    ).toEqual({
      ok: true,
      input: { orgId, list: "equipment", rev: 3, team: false },
    });
  });

  it("shows a category by its label or with an initial capital, and saves only label changes", () => {
    const def = list({
      amount: true,
      categories: ["gst" as never, "income tax" as never, "office" as never],
      categoryLabels: { gst: "GST" as never },
    });
    expect(
      avalonListRow(record({ listCategory: "gst" as never }), def, context).cells.category,
    ).toBe("GST");
    expect(
      avalonListRow(record({ listCategory: "income tax" as never }), def, context).cells.category,
    ).toBe("Income tax");
    expect(
      avalonListRow(record({ listCategory: "office" as never }), def, context).cells.category,
    ).toBe("Office");
    const draft = avalonListEditDraftOf(def);
    expect(draft.categoryLabels).toEqual({
      gst: "GST",
      "income tax": "Income tax",
      office: "Office",
    });
    expect(
      avalonListEditInput(orgId, def, {
        ...draft,
        categoryLabels: { gst: " ", "income tax": "Direct tax", office: "Office" },
        payments: true,
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId,
        list: "equipment",
        rev: 3,
        categoryLabels: { gst: null, "income tax": "Direct tax" },
        payments: true,
      },
    });
    const renamed = list({
      amount: true,
      categories: ["income tax" as never],
      categoryLabels: { "income tax": "Direct tax" as never },
    });
    expect(
      avalonListEditInput(orgId, renamed, {
        ...avalonListEditDraftOf(renamed),
        categoryLabels: { "income tax": "Income tax" },
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId,
        list: "equipment",
        rev: 3,
        categoryLabels: { "income tax": null },
      },
    });
  });

  it("leads with what is still owed or was received, and makes none a filter of its own", () => {
    const inr = (minor: number) => [{ minor, currency: "INR" }];
    const def = list({ amount: true, payments: true, categories: ["rent" as never] });
    const byCategory = { ...AVALON_LIST_DEFAULT_FILTER, groupBy: "category" as const };
    const header = avalonListHeader(
      def,
      byCategory,
      {
        total: inr(15_000_000),
        owed: inr(6_000_000),
        groups: [
          { group: "rent", count: 1, total: inr(10_000_000), owed: inr(6_000_000) },
          { group: null, count: 1, total: inr(5_000_000), owed: [] },
        ],
      },
      2,
    );
    expect(header.figures).toEqual([
      { id: "owed", label: "Still owed", lines: ["₹60,000"] },
      { id: "total", label: "Billed", lines: ["₹1,50,000"] },
    ]);
    expect(header.groups.map((group) => [group.label, group.totals, group.billed])).toEqual([
      ["Rent", ["₹60,000"], "₹1,00,000 billed"],
      ["No category", ["Nothing"], "₹50,000 billed"],
    ]);
    const none = header.groups[1]!.narrowed!;
    expect(avalonListQuery(orgId, def.list, none)).toMatchObject({ listCategory: null });
    expect(avalonListNarrowings(none, def)[0]).toMatchObject({ label: "No category" });
    // The Filter's one chip names every narrowing, and clearing it keeps search and the split.
    expect(avalonListFilterLabel(def, byCategory)).toBeNull();
    expect(avalonListFilterLabel(def, { ...none, noParty: true })).toBe("No category · No client");
    expect(avalonListFilterCleared({ ...none, text: "rent" })).toEqual({
      ...byCategory,
      text: "rent",
    });
    expect(avalonListQuery(orgId, def.list, { ...byCategory, noParty: true })).toMatchObject({
      party: null,
    });
    // A paid window leads with the payments made in it; a plain list has one unnamed figure.
    expect(
      avalonListHeader(
        def,
        AVALON_LIST_DEFAULT_FILTER,
        { total: inr(100), owed: inr(60), received: inr(40), groups: [] },
        1,
      ).figures.map((figure) => figure.label),
    ).toEqual(["Paid", "Billed"]);
    expect(
      avalonListHeader(
        list({ amount: true }),
        AVALON_LIST_DEFAULT_FILTER,
        { total: inr(100), groups: [] },
        1,
      ).figures,
    ).toEqual([{ id: "total", label: null, lines: ["₹1"] }]);
    // Quotes total only what is out and what was won, never one sum across drafts.
    const quotes = avalonListHeader(
      list({ amount: true }),
      AVALON_LIST_DEFAULT_FILTER,
      { total: inr(300), sent: inr(100), accepted: inr(200), groups: [] },
      3,
    );
    expect(quotes.totals).toEqual([]);
    expect(quotes.summary).toBe("Sent, waiting: ₹1 · Accepted: ₹2");
    // Bank rows add money in and out apart, then their net, which may go below zero; `total`
    // stays the plain sum older phone builds show. A side with nothing in it goes unsaid.
    const out = { moneyIn: inr(100), moneyOut: inr(300), net: inr(-200), total: inr(400) };
    const outOnly = { moneyIn: [], moneyOut: inr(300), net: inr(-300), total: inr(300) };
    const inOnly = { moneyIn: inr(100), moneyOut: [], net: inr(100), total: inr(100) };
    const bank = avalonListHeader(
      list({ amount: true }),
      { ...AVALON_LIST_DEFAULT_FILTER, groupBy: "month" },
      {
        ...out,
        groups: [
          { group: "2026-09", count: 1, ...inOnly },
          { group: "2026-10", count: 1, ...outOnly },
          { group: "2026-11", count: 2, ...out },
        ],
      },
      4,
    );
    expect([bank.figures, bank.totals, bank.summary]).toEqual([
      [
        { id: "moneyIn", label: "Money in", lines: ["₹1"] },
        { id: "moneyOut", label: "Money out", lines: ["₹3"] },
        { id: "net", label: "Net", lines: ["−₹2"] },
      ],
      [],
      "Money in: ₹1 · Money out: ₹3 · Net: −₹2",
    ]);
    expect(bank.groups.map((group) => [group.totals, group.billed])).toEqual([
      [["−₹2"], "₹1 in · ₹3 out"],
      [["−₹3"], "₹3 out"],
      [["₹1"], "₹1 in"],
    ]);
    expect(
      avalonListFilterParam(JSON.stringify({ noParty: true, noCategory: true })),
    ).toMatchObject({
      noParty: true,
      noCategory: true,
      party: null,
      category: null,
    });
  });

  it("turns each kind of edited detail into what the host stores, or says why not", () => {
    const check = (
      type: AvalonListFieldView["type"],
      draft: string | ReadonlyArray<string> | null,
    ) => avalonFieldCheck({ type, label: "Detail" }, draft, "INR");
    expect(check("text", "  Q3 lease ")).toEqual({ ok: true, value: "Q3 lease" });
    expect(check("text", " ")).toEqual({ ok: true, value: null });
    expect(check("text", "x".repeat(501)).ok).toBe(false);
    expect(check("choice", "upi")).toEqual({ ok: true, value: "upi" });
    expect(check("date", "2026-11-10")).toEqual({ ok: true, value: "2026-11-10" });
    expect(check("date", "10 Nov").ok).toBe(false);
    expect(check("money", "9,000")).toEqual({
      ok: true,
      value: { minor: 900_000, currency: "INR" },
    });
    expect(check("money", "$120.50")).toEqual({
      ok: true,
      value: { minor: 12_050, currency: "USD" },
    });
    expect(check("money", "lots").ok).toBe(false);
    expect(check("number", " 1,200.5 ")).toEqual({ ok: true, value: "1200.5" });
    expect(check("number", "-3")).toEqual({ ok: true, value: "-3" });
    expect(check("number", "a dozen")).toEqual({
      ok: false,
      problem: "Detail takes a number, such as 12 or 3.5.",
    });
    expect(check("yesno", "Yes")).toEqual({ ok: true, value: "yes" });
    expect(check("yesno", "")).toEqual({ ok: true, value: null });
    expect(check("yesno", "maybe")).toEqual({ ok: false, problem: "Detail takes yes or no." });
    expect(check("file", ["a", "b"])).toEqual({ ok: true, value: ["a", "b"] });
    expect(check("file", [])).toEqual({ ok: true, value: null });
    expect(
      check(
        "file",
        Array.from({ length: 11 }, (_, index) => `f${index}`),
      ).ok,
    ).toBe(false);
    expect(avalonPrincipalValue({ _tag: "agent", agentId: "fin" as never })).toBe("agent:fin");

    const received = { minor: 4_000_000, currency: "INR" };
    expect(avalonAmountCheck("", "INR", null)).toEqual({ ok: true, value: null });
    expect(avalonAmountCheck("", "INR", received).ok).toBe(false);
    expect(avalonAmountCheck("USD 500", "INR", received).ok).toBe(false);
    expect(avalonAmountCheck("39,999.99", "INR", received)).toEqual({
      ok: false,
      problem:
        "₹40,000.00 has already been received, so the amount can't be less. Take a payment back first.",
    });
    expect(avalonAmountCheck("40000", "INR", received)).toEqual({ ok: true, value: received });
    // A refund's amount edits below zero, as it was added; elsewhere, and zero anywhere, it can't.
    expect([
      avalonAmountCheck("-500", "INR", null, true),
      avalonAmountCheck("-500", "INR", null).ok,
      avalonAmountCheck("0", "INR", null, true).ok,
    ]).toEqual([{ ok: true, value: { minor: -50_000, currency: "INR" } }, false, false]);
    // The host's slip refusal is one line in a person's words; any other error is not one.
    const slip = (largest: { minor: number; currency: string } | null) =>
      new AvalonChatError({
        reason: "invalid_state",
        message: "Check the amount.",
        farAbove: { list: "Expenses", largest },
      });
    expect(avalonAmountSlipLine(slip({ minor: 4_800_000, currency: "INR" }))).toBe(
      "That is far above anything in Expenses so far (the largest is ₹48,000). Save it anyway?",
    );
    expect(avalonAmountSlipLine(slip({ minor: 1_250, currency: "USD" }))).toBe(
      "That is far above anything in Expenses so far (the largest is $12.50). Save it anyway?",
    );
    expect(avalonAmountSlipLine(slip(null))).toBe(
      "That is far above what Expenses holds so far. Save it anyway?",
    );
    expect(
      avalonAmountSlipLine(
        new AvalonChatError({ reason: "invalid_state", message: "Check the amount." }),
      ),
    ).toBeNull();
    // The first save asks the host to check; the same amount again keeps it; a changed one asks.
    const asked = { line: "Save it anyway?", about: "4,80,00,000" };
    expect(avalonAmountConfirmed(null, "4,80,00,000")).toEqual({ amountConfirmed: false });
    expect(avalonAmountConfirmed(asked, "4,80,00,000")).toEqual({ amountConfirmed: true });
    expect(avalonAmountConfirmed(asked, "48,000")).toEqual({ amountConfirmed: false });
    expect(avalonAmountAsking(asked, "48,000")).toBeNull();
    // What an edit starts with reads back as the same amount.
    for (const money of [
      { minor: 5_000_050, currency: "INR" },
      { minor: 12_000, currency: "USD" },
      { minor: 1200, currency: "JPY" },
    ])
      expect(avalonParseMoney(avalonMoneyDraft(money, "INR"), "INR")).toEqual(money);
    // Each symbol an amount is shown with reads back as its own currency, not as dollars.
    expect(
      ["S$40", "A$40", "CA$40", "HK$40", "NZ$40", "US$40", "$40", "€40", "¥40", "CN¥40"].map(
        (text) => avalonParseMoney(text, "INR")?.currency,
      ),
    ).toEqual(["SGD", "AUD", "CAD", "HKD", "NZD", "USD", "USD", "EUR", "JPY", "CNY"]);
  });
});

describe("payment receipt entry fields", () => {
  const receiptsDef = list({
    list: AvalonListId.make("receipts"),
    name: "Receipts" as AvalonListDefinition["name"],
    prefix: "RCT",
    states: ["open", "waiting", "dropped"],
    stateLabels: { open: "Draft" as never, waiting: "Issued" as never, dropped: "Void" as never },
    defaultState: "open",
    sensitive: true,
    amount: true,
    dateLabel: "Received on",
    fields: [
      { key: "number", label: "Receipt number", type: "text", sensitive: false },
      { key: "towards", label: "Towards", type: "text", sensitive: false },
      {
        key: "mode",
        label: "Mode",
        type: "choice",
        choices: ["bank transfer", "upi", "cheque", "cash", "card", "other"],
        sensitive: false,
      },
      { key: "reference", label: "Reference", type: "text", sensitive: false },
      { key: "invoice", label: "Invoice", type: "text", sensitive: false },
      { key: "payment", label: "Payment", type: "text", sensitive: false },
      { key: "file", label: "Receipt file", type: "file", sensitive: true },
    ],
  });

  const receiptDetail: AvalonRecordDetail = {
    ...record({
      key: "RCT-1",
      list: AvalonListId.make("receipts"),
      title: "Received towards INV/26-27/003" as AvalonRecord["title"],
      state: "waiting",
      amount: { minor: 2_500_000, currency: "INR" },
      fields: {
        number: "RCT/26-27/001",
        towards: "Invoice INV/26-27/003",
        mode: "bank transfer",
        reference: "UTR987654321",
        invoice: "INV-3",
        payment: "pay_8a3f9c0d1e2b3c4d5e6f",
      },
    }),
    notes: "",
    links: [],
    changes: [],
    comments: [],
    files: [],
    seq: 1,
    source: { chatId: null, messageId: null },
    assignedBy: null,
    assignedAt: null,
    createdBy: { _tag: "person", personId: "owner" as never },
  };

  it("hides raw internal invoice key and pay_ payment id and labels reference as Payment reference", () => {
    const entry = avalonListEntryView(receiptDetail, receiptsDef, context);
    expect(entry.fields.map((field) => field.key)).toEqual([
      "number",
      "towards",
      "mode",
      "reference",
      "file",
    ]);
    expect(entry.fields.find((field) => field.key === "reference")).toMatchObject({
      label: "Payment reference",
      text: "UTR987654321",
    });
    expect(entry.fields.map((field) => field.text).join(" ")).not.toContain("pay_");
    expect(entry.fields.map((field) => field.text).join(" ")).not.toContain("INV-3");

    const columns = avalonListColumns(receiptsDef, [receiptDetail]);
    expect(columns[0]?.label).toBe("Receipt");
    expect(columns.map((column) => column.id)).not.toContain("field:payment");
    expect(columns.map((column) => column.id)).not.toContain("field:invoice");
    expect(columns.find((column) => column.id === "field:reference")?.label).toBe(
      "Payment reference",
    );

    const row = avalonListRow(receiptDetail, receiptsDef, context);
    expect(row.cells["field:payment"]).toBeUndefined();
    expect(row.cells["field:invoice"]).toBeUndefined();
    expect(row.cells["field:reference"]).toBe("UTR987654321");
  });

  it("hides internal bookkeeping fields, labels built-in fields, and heads the first column with the list's noun", () => {
    const rawFields = (keys: ReadonlyArray<string>) =>
      keys.map((key) => ({ key, label: key as never, type: "text" as const, sensitive: false }));

    const workDef = list({
      list: AvalonListId.make("work"),
      name: "Work" as AvalonListDefinition["name"],
      prefix: "W",
      builtIn: true,
      categories: ["task", "issue", "obligation", "meeting"] as never,
      dueLabel: "Due" as never,
      fields: rawFields([
        "milestone",
        "size",
        "reason",
        "untold",
        "fromDoc",
        "fromSection",
        "fromHash",
        "attendees",
        "where",
        "from",
        "alsoOn",
        "promisedTo",
      ]),
    });
    const workRecord = record({
      key: "W-1",
      fields: {
        milestone: "M-1",
        untold: "person:owner",
        fromDoc: "D-2",
        fromSection: "payments",
        fromHash: "abc123",
        reason: "picked by lead",
      },
    });
    const workColumns = avalonListColumns(workDef, [workRecord]);
    expect(workColumns.map((column) => column.label)).toEqual([
      "Task",
      "Status",
      "Category",
      "Due",
      "Milestone",
      "Size",
      "Attendees",
      "Where",
      "Where it was promised",
      "With",
      "Promised to",
    ]);
    const workRow = avalonListRow(workRecord, workDef, context);
    expect(workRow.cells["field:milestone"]).toBe("M-1");
    for (const hidden of ["reason", "untold", "fromDoc", "fromSection", "fromHash"]) {
      expect(workRow.cells[`field:${hidden}`]).toBeUndefined();
    }

    const projectsDef = list({
      list: AvalonListId.make("projects"),
      name: "Projects" as AvalonListDefinition["name"],
      prefix: "P",
      builtIn: true,
      categories: ["campaign"] as never,
      dueLabel: "Target" as never,
      fields: rawFields([
        "repos",
        "billing",
        "value",
        "billableHours",
        "hourlyRate",
        "hourlyCap",
        "agreedTotal",
        "startsOn",
        "renewsOn",
        "noticeDays",
        "members",
        "audience",
      ]),
    });
    expect(avalonListColumns(projectsDef, [record({ key: "P-1" })]).map((c) => c.label)).toEqual([
      "Project",
      "Status",
      "Category",
      "Target",
      "Repos",
      "Billing",
      "Value",
      "Billable hours",
      "Hourly rate",
      "Project cap",
      "Agreed total",
      "Starts",
      "Renews on",
      "Notice days",
      "People",
      "Audience",
    ]);

    const clientsDef = list({
      list: AvalonListId.make("clients"),
      name: "Clients" as AvalonListDefinition["name"],
      prefix: "C",
      builtIn: true,
      categories: ["client", "vendor", "prospect"] as never,
      fields: rawFields([
        "terms",
        "address",
        "gstin",
        "accountsForTax",
        "placeOfSupply",
        "source",
        "tags",
        "nickname",
      ]),
    });
    expect(avalonListColumns(clientsDef, [record({ key: "C-1" })]).map((c) => c.label)).toEqual([
      "Client",
      "Status",
      "Category",
      "Terms",
      "Billing address",
      "Tax number",
      "Accounts for the tax themselves",
      "Place of supply",
      "Came from",
      "Tags",
      "Nickname",
    ]);

    const contactsDef = list({
      list: AvalonListId.make("contacts"),
      name: "Contacts" as AvalonListDefinition["name"],
      prefix: "CT",
      builtIn: true,
      fields: rawFields(["role", "email", "phone", "emails", "phones", "tags", "billing"]),
    });
    expect(avalonListColumns(contactsDef, [record({ key: "CT-1" })]).map((c) => c.label)).toEqual([
      "Contact",
      "Status",
      "Role",
      "Email",
      "Phone",
      "Tags",
      "Gets invoices",
    ]);

    const dealsDef = list({
      list: AvalonListId.make("deals"),
      name: "Deals" as AvalonListDefinition["name"],
      prefix: "DL",
      builtIn: true,
      dueLabel: "Expected" as never,
      fields: rawFields(["stage", "value", "source", "lostReason", "concerns"]),
    });
    expect(avalonListColumns(dealsDef, [record({ key: "DL-1" })]).map((c) => c.label)).toEqual([
      "Deal",
      "Status",
      "Expected",
      "Stage",
      "Value",
      "Came from",
      "Lost reason",
      "Concerns",
    ]);

    const goalsDef = list({
      list: AvalonListId.make("goals"),
      name: "Goals" as AvalonListDefinition["name"],
      prefix: "G",
      builtIn: true,
      fields: rawFields([
        "measure",
        "target",
        "current",
        "unit",
        "startsOn",
        "direction",
        "above",
        "below",
        "every",
        "spec",
        "source",
      ]),
    });
    expect(avalonListColumns(goalsDef, [record({ key: "G-1" })]).map((c) => c.label)).toEqual([
      "Goal",
      "Status",
      "Measures",
      "Target",
      "Now at",
      "Counts",
      "From",
    ]);

    const docsDef = list({
      list: AvalonListId.make("docs"),
      name: "Docs" as AvalonListDefinition["name"],
      prefix: "D",
      builtIn: true,
      fields: rawFields(["home"]),
    });
    expect(avalonListColumns(docsDef, [record({ key: "D-1" })]).map((c) => c.label)).toEqual([
      "Doc",
      "Status",
    ]);

    const invoicesDef = list({
      list: AvalonListId.make("invoices"),
      name: "Invoices" as AvalonListDefinition["name"],
      prefix: "INV",
      amount: true,
    });
    expect(avalonListColumns(invoicesDef, [record({ key: "INV-1" })])[0]?.label).toBe("Invoice");

    // Counterexamples: custom lists use their own noun and keep user fields even if a key collides
    // with a built-in internal name, and fall back to "Entry" when no noun is present.
    const customNamed = list({
      list: AvalonListId.make("leave_requests"),
      name: "Leave requests" as AvalonListDefinition["name"],
      noun: "leave request" as never,
      prefix: "LR",
      fields: [{ key: "reason", label: "Reason" as never, type: "text", sensitive: false }],
    });
    expect(avalonListColumns(customNamed, [record({ key: "LR-1" })]).map((c) => c.label)).toEqual([
      "Leave request",
      "Status",
      "Reason",
    ]);
    const customNoNoun = list({
      list: AvalonListId.make("equipment"),
      name: "Equipment" as AvalonListDefinition["name"],
      prefix: "EQ",
    });
    expect(avalonListColumns(customNoNoun, [record({ key: "EQ-1" })])[0]?.label).toBe("Entry");

    // Every built-in column name is read from the catalog; a list's own words stay as they are.
    const marked = ((message: string | Msg) => `«${mSource(message)}»`) as M;
    expect(
      [
        workDef,
        projectsDef,
        clientsDef,
        contactsDef,
        dealsDef,
        goalsDef,
        docsDef,
        invoicesDef,
        customNamed,
        customNoNoun,
      ]
        .flatMap((def) => avalonListColumns(def, [workRecord], marked))
        .map((column) => column.label)
        .filter((label) => !label.startsWith("«")),
    ).toEqual(["Leave request", "Reason"]);
  });

  it("only revision-checked expenses offer inline settlement", () => {
    const invoiceDef = {
      list: AvalonListId.make("invoices"),
      states: ["open", "waiting", "done", "dropped"] as const,
      numbering: { prefix: "INV-" },
    } as unknown as AvalonListDefinition;
    const expenseDef = {
      list: AvalonListId.make("expenses"),
      states: ["open", "done", "dropped"] as const,
    } as unknown as AvalonListDefinition;
    const balance = { minor: 50_000, currency: "INR" };

    // Invoices (issued or draft) are NOT 1-tap payable — they are paid only through Record payment
    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("invoices"),
          state: "waiting",
          confirmed: true,
          rev: 1,
          balance,
        },
        invoiceDef,
      ),
    ).toBeNull();

    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("invoices"),
          state: "open",
          confirmed: true,
          rev: 1,
          balance,
        },
        invoiceDef,
      ),
    ).toBeNull();

    // A list balance may be stale: only the payment form can accept an explicit amount.
    expect(
      avalonRowPayable(
        { list: AvalonListId.make("instalments"), state: "open", confirmed: true, rev: 2, balance },
        null,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("expenses"),
          state: "open",
          confirmed: true,
          rev: 2,
          balance,
        },
        expenseDef,
      ),
    ).toBeNull();

    // Open confirmed expense without balance (standard bill) is payable via state update
    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("expenses"),
          state: "open",
          confirmed: true,
          rev: 2,
        },
        expenseDef,
      ),
    ).toEqual({ kind: "state", rev: 2, from: "open" });

    // Suggested, closed, void, quote, credit note, and zero-balance entries are NOT payable
    expect(
      avalonRowPayable(
        { list: AvalonListId.make("expenses"), state: "open", confirmed: false, rev: 1, balance },
        expenseDef,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        { list: AvalonListId.make("expenses"), state: "done", confirmed: true, rev: 1, balance },
        expenseDef,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        { list: AvalonListId.make("expenses"), state: "dropped", confirmed: true, rev: 1, balance },
        expenseDef,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("expenses"),
          state: "open",
          confirmed: true,
          rev: 1,
          balance: { minor: 0, currency: "INR" },
        },
        expenseDef,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        { list: AvalonListId.make("quotes"), state: "open", confirmed: true, rev: 1, balance },
        null,
      ),
    ).toBeNull();
    expect(
      avalonRowPayable(
        {
          list: AvalonListId.make("credit_notes"),
          state: "open",
          confirmed: true,
          rev: 1,
          balance,
        },
        null,
      ),
    ).toBeNull();
  });
});

describe("avalonListMissing", () => {
  it("tells a lead without Money a list isn't theirs, and anyone with Money that it's gone", () => {
    const gone = { title: AVALON_LISTS.listGone, detail: AVALON_LISTS.goneDetail };
    // A lead's lists leave Money's out: an invoices link is refused as a member hears it.
    expect(avalonListMissing({ access: "member", places: { money: false } })).toBe(
      AVALON_LISTS.onlyOwner,
    );
    expect(avalonListMissing({ access: "member", places: { money: true } })).toEqual(gone);
    for (const access of ["owner", "co_owner"] as const)
      expect(avalonListMissing({ access, places: { money: false } })).toEqual(gone);
    // Before the host says who this is, a missing list reads as gone, as before.
    expect(avalonListMissing(null)).toEqual(gone);
    expect(avalonListMissing({ access: "member" })).toEqual(gone);
  });
});

describe("avalonListStateLabel", () => {
  it("says what Tasks says on the Work list and keeps a list's own names", () => {
    const work = { list: "work", stateLabels: {} };
    expect(
      ["open", "doing", "waiting", "done"].map((state) =>
        avalonListStateLabel(work, state as "open"),
      ),
    ).toEqual(["Not started", "In progress", "Waiting", "Done"]);
    expect(avalonListStateLabel({ list: "inspections", stateLabels: {} }, "open")).toBe("Open");
    expect(avalonListStateLabel(null, "doing")).toBe("In progress");
    expect(avalonListStateLabel({ list: "work", stateLabels: { open: "Queued" } }, "open")).toBe(
      "Queued",
    );
  });
});
