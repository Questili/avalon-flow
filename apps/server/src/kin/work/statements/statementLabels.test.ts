import { assert, describe, it } from "@effect/vitest";

import { readStatementFile } from "./statementFiles.ts";
import { pdf } from "./statementPdf.testkit.ts";
import { stated } from "./statementProof.ts";

const opening = "Opening Balance: 1000.00";
const closing = "Closing Balance: 850.00";
const previous = "Previous Balance: 1000.00";
const total = "Total Amount Due: 1150.00";
const account = [100_000, 85_000, "adds_up", "adds_up"] as const;
const card = [100_000, 115_000, "adds_up", "adds_up"] as const;
const noClose = [100_000, null, "unchecked", "adds_up"] as const;
const noOpen = [null, 85_000, "unchecked", "adds_up"] as const;
const neither = [null, null, "unchecked", "adds_up"] as const;
const partial = ["Min. Amount Due", "Minimum Amount Due", "Min Amt Due", "Interest amount due"];

type Status = "adds_up" | "unchecked" | "off";
type Result = readonly [
  opening: number | null,
  closing: number | null,
  withoutBalance: Status,
  withBalance: Status,
];
type Sample = {
  summary: string;
  card?: boolean;
  main: Result;
  change?: { reason: string; expected: Result };
  description?: string;
  footer?: string;
  carry?: boolean;
};

const orders = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
const grids = (extra: string, isCard: boolean) => {
  const labels = isCard
    ? ["Previous Balance", "Total Amount Due", extra]
    : ["Opening Balance", "Closing Balance", extra];
  const values = [
    "1000.00",
    isCard ? "1150.00" : "850.00",
    extra.includes("Date") ? "15-05-2026" : "12.00",
  ];
  return orders.map((order) => ({
    summary: [labels, values].map((row) => order.map((i) => row[i]).join("|")).join("\n"),
    card: isCard,
    main: isCard ? card : account,
  }));
};

// Captured through readStatementFile at 2c394332d8c. Pipes separate cells, not words.
const samples: Sample[] = [
  ...[
    "Your Total Amount Due: 1150.00",
    "Statement summary - Total Dues: 1150.00",
    "Statement Total Amount Due 1,150.00",
    "Total Dues: 1150.00",
    total,
    "Summary: Total Amount Due - 1150.00",
    "Details |Total Amount Due|1150.00",
    "Current month total dues: 1150.00",
    "As of 30-04-2026: TOTAL AMOUNT DUE 1150.00",
    "Your total dues INR 1,150.00",
    "TOTAL AMOUNT DUE: Rs. 1150.00",
    "Payment Due Date: 15-05-2026|Total Dues: 1150.00",
    ...partial.map((label) => label + ": 250.00\n" + total),
    "Min Amt Due: 250.00|" + total,
  ].map((line) => ({ summary: previous + "\n" + line, card: true, main: card })),
  { summary: "Previous Balance|Total Amount Due\n1000.00|1150.00", card: true, main: card },
  { summary: previous + " " + total, card: true, main: card },
  {
    summary: previous + " Total Amount Due: 1200.00",
    card: true,
    main: [100_000, 120_000, "off", "off"],
  },
  {
    summary: "Previous Balance (Rs.)|Total Amount Due (Rs.)\n1000.00|1150.00",
    card: true,
    main: card,
  },
  {
    summary: "Previous payments|Previous Balance|Total Amount Due*\n10.00|1000.00|1150.00",
    card: true,
    main: card,
  },
  { summary: "Last Statement Balance|Total Amount Due*\n1000.00|1150.00", card: true, main: card },
  { summary: "Last Statement Balance: 1000.00\nAmount Due: 1150.00", card: true, main: neither },
  ...[
    "Amount Due",
    "Amount Due Date",
    "Payment Due Date",
    "Total Due",
    "Total Amount Dues",
    "Closing",
    "Statement Closing",
    "Outstanding",
    "Total Balance",
    "Total Bal",
    "Closing Dues",
    ...partial,
  ].map((label) => ({ summary: previous + "\n" + label + ": 1150.00", card: true, main: noClose })),
  ...[
    "Amount Due Date",
    "Payment Due Date",
    "Last Statement Date",
    "Previous payments",
    ...partial,
  ].flatMap((label) => grids(label, true)),
  ...[
    "Amount Due",
    "Opening Date",
    "Closing date",
    "Statement Closing",
    "Interest amount due",
  ].flatMap((label) => grids(label, false)),
  ...[
    "Opening Balance|Closing Balance\n1000.00|850.00",
    opening + "\n" + closing,
    opening + "\nAmount due: 12.00\n" + closing,
    opening + "\nStatement Closing: 30.04.2026\n" + closing,
    "Opening Balance (INR)|Closing Balance (INR)\n1000.00|850.00",
    "Opening Balance as on 01-04-2026|Closing Balance as on 30-04-2026\n1000.00|850.00",
    "Opening Balance|Closing Balance (₹)\n1000.00|850.00",
    "2026-03-31|Previous period|123.00\n" + opening + "\n" + closing,
    "Account: Opening Balance 1,000.00 Closing Balance 850.00",
    "Opening Balance|1000.00|Closing Balance|850.00",
    "Statement Opening Balance - 1000.00\nStatement Closing Bal - 850.00",
    "01/04/2026 Opening Balance 1000.00\n30/04/2026 Closing Balance 850.00",
    "Opening Balance: INR 1000.00\nClosing Balance: INR 850.00",
    "Opening Balance: 1000.00 Cr\nClosing Balance: 850.00 Cr",
    "Opening Balance: 1000.00\nClosing Bal: 850.00",
    "Opening Bal|Closing Bal\n1000.00|850.00",
    "Previous Bal*|Total Balance (INR)\n1000.00|850.00",
    "Previous Statement Balance|Total Bal\n1000.00|850.00",
    "Previous Due|Closing Dues\n1000.00|850.00",
    "Previous Dues|Total Dues\n1000.00|850.00",
    "Opening Dues|Total Due\n1000.00|850.00",
    "Opening Statement Balance|Total Amount Due\n1000.00|850.00",
    "Last Statement Bal|Closing Balance\n1000.00|850.00",
    "Last Statement Due|Closing Bal\n1000.00|850.00",
    "Last Statement Dues|Closing Due\n1000.00|850.00",
    "Opening Due|Closing Amount Due\n1000.00|850.00",
    "Opening-Balance|Closing-Balance\n1000.00|850.00",
    "OpeningBalance|ClosingBalance\n1000.00|850.00",
    "Opening Balance: 1000.00\nClosing Balance: 850.00\nClosing Balance: 123.00",
    "Opening Balance: 1000.00\nB/F: 500.00\nClosing Balance: 850.00\nC/F: 200.00",
    "Carried forward: 123.00\n" + opening + "\n" + closing,
    "Your Previous Balance: 1000.00\nYour Closing Balance: 850.00",
    "Opening Balance: 1000.00\nOpening Balance: 123.00\nClosing Balance: 850.00",
  ].map((summary) => ({ summary, main: account })),
  { summary: opening, footer: "Interest amount due: 12.00\n" + closing, main: account },
  { summary: opening, footer: closing, main: account },
  { summary: opening + "\nClosing Balance: 800.00", main: [100_000, 80_000, "off", "off"] },

  ...[
    "Opening Bal transfer",
    "B/F adjustment",
    "Brought forward",
    "Carried forward",
    "Opening Date",
    "Closing date",
    "Previous payments",
  ].map((description) => ({ summary: "", description, main: neither })),
  {
    summary: "",
    description: "Closing balance fee",
    main: [null, 1000, "unchecked", "off"],
    change: { reason: "fee is a debit", expected: neither },
  },
  {
    summary: "Balance Brought Forward: 1000.00\nBalance Carried Forward: 850.00",
    main: neither,
    change: { reason: "brought/carried forward", expected: account },
  },
  {
    summary: "B/F: 1000.00\nC/F: 850.00",
    main: neither,
    change: { reason: "B/F and C/F", expected: account },
  },
  {
    summary: "Opening Bal: 1000.00\nClosing Bal: 850.00",
    main: noOpen,
    change: { reason: "inline Opening Bal", expected: account },
  },
  {
    summary: "Brought Forward|Carried Forward\n1000.00|850.00",
    main: neither,
    change: { reason: "forward grid", expected: account },
  },
  {
    summary: "B/F|C/F\n1000.00|850.00",
    main: neither,
    change: { reason: "B/F and C/F grid", expected: account },
  },
  {
    summary: "",
    carry: true,
    footer: "C/F: 850.00",
    main: neither,
    change: { reason: "dated B/F and final C/F, not intermediate carries", expected: account },
  },
  {
    summary: "Balance Brought Forward: 1000.00",
    main: neither,
    change: { reason: "brought forward", expected: noClose },
  },
  {
    summary: "Opening Bal: 1000.00",
    main: neither,
    change: { reason: "inline Opening Bal", expected: noClose },
  },
  {
    summary: "Opening Bal.: 1000.00\nClosing Bal.: 850.00",
    main: neither,
    change: { reason: "abbreviations with stops", expected: account },
  },
  {
    summary: "B/F: 1000.00",
    footer: "C/F: 850.00",
    main: neither,
    change: { reason: "carry at statement ends", expected: account },
  },
  {
    summary: "Opening Balance: 1000.00\nC/F: 850.00",
    main: noClose,
    change: { reason: "inline C/F", expected: account },
  },
  {
    summary:
      "Balance Brought Forward: 123.00\n" +
      opening +
      "\nBalance Carried Forward: 456.00\n" +
      closing,
    main: account,
  },
  {
    summary: "B/F|C/F|Opening Balance|Closing Balance\n123.00|456.00|1000.00|850.00",
    main: account,
  },
];

const table = (sample: Sample, balance: boolean) => {
  const fee = sample.description === "Closing balance fee";
  const lines = (summary: string) =>
    summary === "" ? [] : summary.split("\n").map((line) => line.split("|"));
  return [
    ...(sample.card ? [["Credit Card Statement"]] : []),
    ...lines(sample.summary),
    ...[
      ["Date", "Description", "Debit", "Credit", "Balance"],
      ...(sample.carry
        ? [["2026-04-01", balance ? "B/F" : "B/F: 1000.00", "", "", "1000.00"]]
        : []),
      [
        "2026-04-02",
        sample.description ?? "Cafe",
        fee ? "10.00" : "100.00",
        "",
        sample.card ? "1100.00" : fee ? "990.00" : "900.00",
      ],
      ...(sample.carry ? [["C/F: 900.00"], ["B/F: 900.00"]] : []),
      ["2026-04-03", "Gas", fee ? "140.00" : "50.00", "", sample.card ? "1150.00" : "850.00"],
    ].map((row) => (balance ? row : row.slice(0, 4))),
    ...lines(sample.footer ?? ""),
  ];
};

const file = (sample: Sample | "dated opening", format: "csv" | "pdf", balance: boolean) => {
  const rows =
    sample === "dated opening"
      ? [
          ["Date", "Description", "Amount", "Balance"],
          ["2026-04-01", "Opening Balance", "1000.00", "1000.00"],
          ["2026-04-02", "Cafe", "100.00", "900.00"],
          ["2026-04-03", "Gas", "50.00", "850.00"],
        ].map((row) => (balance ? row : row.slice(0, -1)))
      : table(sample, balance);

  return format === "csv"
    ? new TextEncoder().encode(
        rows
          .map((row) => row.map((cell) => (cell.includes(",") ? '"' + cell + '"' : cell)).join(","))
          .join("\n"),
      )
    : pdf([rows.map((row) => row.map((text, i) => ({ text, x: [35, 145, 350, 465, 555][i]! })))]);
};

const resultOf = async (bytes: Uint8Array, description?: string) => {
  const outcome = await readStatementFile(bytes);
  if (outcome._tag !== "read" && outcome._tag !== "pages") return [null, null, outcome._tag];
  if (description && outcome._tag === "read") {
    assert.deepStrictEqual(
      outcome.statement.rows.map((row) => row.description),
      [description, "Gas"],
    );
    assert.strictEqual(outcome.statement.rows[0]?.direction, "debit");
  }
  const facts = outcome._tag === "read" ? outcome.statement : outcome.facts;
  return [
    facts.openingMinor,
    facts.closingMinor,
    outcome._tag === "read" ? outcome.statement.check.status : "pages",
  ];
};

describe.each(["csv", "pdf"] as const)("%s statement balance labels", (format) => {
  it.each([false, true])(
    "matches main except for named changes (Balance column: %s)",
    async (balance) => {
      for (const sample of samples) {
        const [start, end, without, withBalance] = sample.change?.expected ?? sample.main;
        assert.deepStrictEqual(
          await resultOf(file(sample, format, balance), sample.description),
          [start, end, balance ? withBalance : without],
          JSON.stringify(sample),
        );
      }
      assert.deepStrictEqual(
        await resultOf(file("dated opening", format, balance)),
        format === "pdf" && balance ? [100_000, null, "pages"] : [null, null, "unreadable"],
      );
    },
  );
});

describe("balances supplied by a page reader", () => {
  it.each([
    "Your Total Amount Due: 1150.00",
    "Statement summary - Total Dues: 1150.00",
    previous + " " + total,
    "Statement Total Amount Due 1,150.00",
    "Previous Balance   Amount Due Date   Total Amount Due\n1000.00            15-05-2026        1150.00",
    "Amount Due: 1150.00",
    "Closing: 1150.00",
    "C/F: 1150.00",
    "Balance Carried Forward: 1150.00",
  ])("keeps the page label in %s", (line) => {
    assert.isTrue(stated([line], "closing", 115_000, "INR"));
  });

  it.each(["Opening", "Previous", "Last Statement Balance", "Balance Brought Forward", "B/F"])(
    "keeps %s as page evidence",
    (label) => {
      assert.isTrue(stated([label + ": 1000.00"], "opening", 100_000, "INR"));
    },
  );

  it.each(partial)("never proves the closing balance with %s", (label) => {
    for (const line of [
      label + ": 250.00",
      label + ": 250.00 " + total,
      label.padEnd(25) + "Total Amount Due\n" + "250.00".padEnd(25) + "1150.00",
    ]) {
      assert.isFalse(stated([line], "closing", 25_000, "INR"));
      if (line.includes("1150.00")) assert.isTrue(stated([line], "closing", 115_000, "INR"));
    }
  });

  it("does not accept a fee as the closing balance", () => {
    assert.isFalse(stated(["2026-04-01 Closing balance fee 10.00"], "closing", 1000, "INR"));
  });
});
