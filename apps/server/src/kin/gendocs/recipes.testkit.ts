import { parseRecipe, type Recipe } from "./recipe.ts";

const read = (text: string): Recipe => {
  const parsed = parseRecipe(text);
  if ("reason" in parsed) throw new Error(parsed.reason);
  return parsed;
};

/** A company's own recipe using every computed function: GST lines, exact sums, words and days. */
export const billedRecipe = read(`---
name: billed
title: Billed work
description: Every figure Avalon Flow works out for a bill.
kind: typst
sensitive: true
inputs:
  invoiceKey: { type: text }
  title: { type: text }
  total: { type: money, required: false }
  taxRecorded: { type: money, required: false }
  issuedOn: { type: date, required: false }
  dueOn: { type: date, required: false }
  number: { type: text, required: false }
  draft: { type: boolean }
  today: { type: date, from: system.today }
  client: { type: text }
  clientAddress: { type: text, required: false }
  clientGstin: { type: text, required: false }
  clientPlace: { type: text, required: false }
  supplier: { type: text, from: company.legalName }
  supplierTrade: { type: text, from: company.tradeName, required: false }
  supplierAddress: { type: text, from: company.address, required: false }
  supplierGstin: { type: text, from: company.gstin, required: false }
  supplierPlace: { type: text, from: company.placeOfSupply, required: false }
  sac: { type: text, from: company.sac, required: false }
  lutNumber: { type: text, required: false }
  lutDate: { type: date, required: false }
  paid:
    type: table
    required: false
    columns: { receipt: text, amount: money, paidOn: date, kind: text }
  billTo: { type: text, required: false }
  lines:
    type: table
    required: false
    columns: { description: text, sac: code, quantity: decimal, unit: text, rate: money, taxRate: decimal }
  gstRate: { type: decimal, required: false }
  exportUnderLut: { type: boolean, required: false }
  notes: { type: text, required: false }
computed:
  gstPercent: { first: [gstRate, "18"] }
  items:
    each:
      rows: lines
      set:
        quantity: { first: [quantity, "1"] }
        amount: { times: [rate, quantity] }
  linesTaxable: { sum: items.amount }
  tax:
    gst:
      taxable: linesTaxable
      total: total
      recordedTax: taxRecorded
      rate: gstPercent
      lines: items
      supplierGstin: supplierGstin
      supplierPlace: supplierPlace
      clientGstin: clientGstin
      clientPlace: clientPlace
      exportUnderLut: exportUnderLut
  words: { words: tax.total }
  issuedDay: { first: [issuedOn, today] }
  issuedText: { date: [issuedDay, "D MMM YYYY"] }
  dueText: { date: [dueOn, "D MMM YYYY"] }
  lutText: { date: [lutDate, "D MMM YYYY"] }
  billedAt: { first: [billTo, clientAddress] }
  paidLines:
    each:
      rows: paid
      set:
        paidText: { date: [paidOn, "D MMM YYYY"] }
  paidTotal: { sum: paid.amount }
  balance: { minus: [tax.total, paidTotal] }
outputs: [billed.pdf]
---
Invented.
`);

/** A table recipe of a month's rows, a CSV per sheet and a workbook. */
export const tableRecipe = read(`---
name: month-table
title: Month's rows
description: One month's rows.
kind: table
inputs:
  month: { type: month }
  bills:
    type: table
    columns: { key: text, state: text, amount: money }
  spend:
    type: table
    columns: { key: text, category: text, amount: money }
workbook: "month-{month}.xlsx"
sheets:
  - name: Bills
    input: bills
    file: "bills-{month}.csv"
    columns:
      - { header: Entry, field: key }
      - { header: Total, field: amount }
      - { header: Currency, field: amount.currency }
    leaveOutOfTotals: { field: state, values: [void] }
  - name: Spend
    input: spend
    file: "spend-{month}.csv"
    columns:
      - { header: Category, field: category }
      - { header: Amount, field: amount }
    totalsBy: category
outputs: ["month-{month}.xlsx", "bills-{month}.csv", "spend-{month}.csv"]
---
Invented.
`);

export const tableSample = JSON.stringify({
  month: "2026-10",
  bills: [{ key: "A-1", state: "open", amount: { minor: 118_000, currency: "INR" } }],
  spend: [{ key: "B-1", category: "Travel", amount: { minor: 5_000, currency: "INR" } }],
});
