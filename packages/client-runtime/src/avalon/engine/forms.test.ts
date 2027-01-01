import { expect, it } from "vite-plus/test";
import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import { avalonAmountTyped, avalonSpaceDraft, avalonSpaceEdit } from "../avalonSpaceFields.ts";
import {
  avalonCellCommand,
  avalonFormCommand,
  avalonFormStart,
  avalonUndo,
  avalonDraftValue,
  avalonLocalDraft,
  avalonFieldSent,
  avalonReadNumber,
} from "./forms.ts";
import {
  avalonCardOddDays,
  avalonFormOddDays,
  avalonLookNow,
  avalonOddDayAsk,
  avalonSettlesDay,
} from "./oddDays.ts";

it("keeps fractional quantities and refuses broken grouping", () => {
  for (const [text, expected] of [
    ["1,5", 1.5],
    ["1,50", 1.5],
    ["5,5", 5.5],
    ["1,200", 1200],
    ["1,200.50", 1200.5],
    ["1.200,50", 1200.5],
    ["1 200,50", 1200.5],
    ["1,2,3", null],
    ["1.20,50", null],
    ["0,125", 0.125],
  ] as const)
    expect(avalonReadNumber(text)).toBe(expected);
  expect(avalonReadNumber("1,200", "de-DE")).toBe(1.2);
  expect(avalonReadNumber("1,50", "en-US")).toBe(1.5);
  expect(avalonReadNumber("1.234.567", "en-US")).toBe(1234567);
  const qty = { name: "qty", type: { _tag: "number", places: 3 } } as const;
  const money = { name: "amount", type: { _tag: "money" }, currency: "KWD" } as const;
  const draft = avalonLocalDraft(
    {
      asks: [
        { ...money, label: "Amount", start: null, need: true },
        { ...qty, label: "Quantity", start: null, need: true },
      ],
    },
    { amount: "1.234", qty: "2.345" },
    "de-DE",
  );
  expect(draft).toEqual({ amount: "1,234", qty: "2,345" });
  expect(avalonFieldSent(money, draft.amount, { locale: "de-DE" })).toMatchObject({
    value: { minor: 1234, currency: "KWD" },
  });
  expect(avalonFieldSent(money, "2 cr")).toMatchObject({
    value: { minor: 20_000_000_000, currency: "KWD" },
  });
  expect(avalonFieldSent(money, "1,234")).toMatchObject({
    ok: false,
    problem: expect.stringContaining("two ways"),
  });
  for (const typed of ["1.250", "1,250"]) {
    expect(
      avalonFieldSent({ ...money, currency: "INR" }, typed, { locale: "en-IN" }),
    ).toMatchObject({ value: { minor: 125_000, currency: "INR" } });
    expect(avalonAmountTyped(typed, "INR", "en-IN")).toBe("₹1,250");
    expect(avalonAmountTyped("-" + typed, "INR", "en-IN")).toBe("-₹1,250");
  }
  expect(avalonAmountTyped("1250.50", "INR", "en-IN")).toBeNull();
  expect(avalonFieldSent(qty, "1,234").ok).toBe(false);
  expect(avalonFieldSent(qty, "1,234", { locale: "de-DE" })).toMatchObject({ value: 1.234 });
  expect(avalonFieldSent(qty, "1,234", { locale: "en-US" })).toMatchObject({ value: 1234 });
});

it("restores exact three-place money and localizes only the draft shown for column editing", () => {
  const money = { _tag: "money" as const, amounts: [{ minor: 12500, currency: "KWD" }] };
  const row = {
    id: "sales:1",
    kind: "sales",
    rev: 1,
    title: "Service",
    stage: "",
    cells: { amount: money },
    can: ["edit"],
  };
  const field = {
    name: "amount",
    label: "Amount",
    type: { _tag: "money" as const },
    worked: false,
    editable: true,
  };
  const changed = { minor: 12345, currency: "KWD" };
  const command = { do: "edit" as const, id: row.id, rev: 1, with: { amount: changed } };
  expect(avalonDraftValue(money, "de-DE")).toBe("12,500");
  expect(avalonCellCommand(row, field, "12,500", { locale: "de-DE" })).toMatchObject({
    command: null,
  });
  expect(avalonCellCommand(row, field, "12,345", { locale: "de-DE" })).toMatchObject({ command });
  expect(avalonCellCommand(row, field, "KWD 12.345", { decimalMark: "." })).toMatchObject({
    command,
  });
  expect(avalonUndo({ row, command, rev: 2, fields: [field], move: undefined })).toEqual([
    { ...command, rev: 2, with: { amount: money.amounts[0] } },
  ]);
});

it("parses locale-formatted record number fields in avalonSpaceEdit", () => {
  const numberField = { name: "qty", label: "Quantity", kind: "number" as const, writes: true };
  expect(avalonSpaceDraft(numberField, 1.2, undefined, "de-DE")).toBe("1,2");
  expect(avalonSpaceEdit(numberField, "1,200", undefined, "de-DE")).toEqual({ qty: 1.2 });
  expect(avalonSpaceEdit(numberField, "1,234", undefined, "de-DE")).toEqual({ qty: 1.234 });
  expect(avalonSpaceEdit(numberField, "1.200", undefined, "de-DE")).toEqual({ qty: 1200 });
  expect(avalonSpaceEdit(numberField, "not-a-number", undefined, "de-DE")).toBeNull();
});

it("sends null for an explicitly cleared optional Add field while omitting untouched blanks", () => {
  const doable = {
    id: "add",
    kind: "clients",
    label: "Add client",
    confirm: false,
    asks: [
      { name: "name", label: "Name", type: { _tag: "text" as const }, need: true, start: null },
      {
        name: "looks_after",
        label: "Looks after",
        type: { _tag: "person" as const, many: false },
        need: false,
        start: { _tag: "people" as const, who: [{ id: "p-me", name: "Rhea" }] },
      },
      {
        name: "valid_until",
        label: "Valid until",
        type: { _tag: "date" as const, time: false },
        need: false,
        start: "2026-12-31",
      },
      { name: "notes", label: "Notes", type: { _tag: "text" as const }, need: false, start: null },
    ],
  };
  const start = avalonFormStart(doable);
  const typed = { name: "Orbit", looks_after: [], valid_until: "" };
  const draft = { ...start, ...typed };
  expect(avalonFormCommand(doable, draft, undefined, { typed })).toEqual({
    ok: true,
    uploads: [],
    command: {
      do: "add",
      kind: "clients",
      with: { name: "Orbit", looks_after: null, valid_until: null },
    },
  });
  // Without explicit `typed` overrides (quick actions / picks), blank fields stay omitted.
  expect(avalonFormCommand(doable, { ...start, name: "Orbit", looks_after: [] })).toEqual({
    ok: true,
    uploads: [],
    command: {
      do: "add",
      kind: "clients",
      with: { name: "Orbit", valid_until: "2026-12-31" },
    },
  });
});

it("asks once about a payment's day that hasn't come or is before its invoice, and never refuses it", () => {
  const look = { now: Date.parse("2027-01-01T09:00:00Z"), zone: "Asia/Kolkata" };
  const invoice = (title: string, day?: string): AvalonEngineDoable => ({
    id: "add",
    kind: "payments",
    label: "Record payment",
    confirm: false,
    asks: [
      {
        name: "paid_on",
        label: "Paid on",
        type: { _tag: "date", time: false },
        need: true,
        start: "2027-01-01",
        happened: {
          by: "invoice",
          counts: true,
          drawn: ["advance"],
          ...(day === undefined ? {} : { after: { day, title } }),
        },
      },
    ],
  });
  const pay = invoice("INV/26-27/002", "2026-12-20");
  const start = avalonFormStart(pay);
  const odd = (paid_on: string, forms = new Map<string, AvalonEngineDoable | undefined>()) =>
    avalonFormOddDays(pay, start, { ...start, paid_on }, forms, look);
  const ask = (day: string, agreed: string | null = null) =>
    avalonOddDayAsk(odd(day), agreed, look, "Add");

  // The day it is filled in with, and any day since the invoice went out, are never asked about.
  for (const day of ["2027-01-01", "2026-12-20", ""]) expect(ask(day)).toBeNull();

  const ahead = ask("2027-02-05")!;
  expect(ahead).toMatchObject({ field: "paid_on", cancel: "Change the day" });
  expect(ahead.title).toBe("Feb 5 hasn't come yet.");
  expect(ahead.detail).toContain("It counts right away");
  const early = ask("2026-01-05")!;
  expect(early.title).toBe("Jan 5, 2026 is before INV/26-27/002, which is dated Dec 20, 2026.");
  expect(early.detail).not.toContain("It counts right away");

  // Their yes is to that day alone.
  expect(ask("2027-02-05", ahead.key)).toBeNull();
  expect(ask("2027-02-06", ahead.key)).not.toBeNull();

  // Another invoice picked on the form is the one it is held against.
  const other = new Map([["invoice", invoice("INV/26-27/001", "2026-01-02")]]);
  expect(odd("2026-01-05", other).size).toBe(0);

  // A change to something else says nothing of the day that was there.
  const edit = { ...pay, id: "edit" };
  const held = { paid_on: "2027-02-05" };
  expect(avalonFormOddDays(edit, held, held, new Map(), look).size).toBe(0);

  // Money that came in as an advance may well be older than the invoice.
  const drawn = {
    ...start,
    paid_on: "2026-01-05",
    advance: [{ id: "advances:1", text: "Deposit" }],
  };
  expect(avalonFormOddDays(pay, start, drawn, new Map(), look).size).toBe(0);
  // So the advance is asked for beside such a day, and stays there once it is picked.
  expect([...avalonSettlesDay(pay, odd("2026-01-05"), start)]).toEqual(["advance"]);
  expect([...avalonSettlesDay(pay, new Map(), drawn)]).toEqual(["advance"]);
  expect(avalonSettlesDay(pay, odd("2027-02-05"), start).size).toBe(0);

  // A page left open past midnight is still drawn for the day before.
  const past = Date.parse("2027-01-01T19:00:00Z");
  const asOf = (now: number) =>
    avalonFormOddDays(pay, start, { paid_on: "2027-01-02" }, new Map(), avalonLookNow(look, now));
  expect(asOf(look.now).size).toBe(1);
  expect(asOf(past).size).toBe(0);

  // Going out counts for nothing on a quote, and several at once are one question that says how many.
  const ways = { id: "move:send", asks: [{ ...pay.asks[0]!, happened: {} }] };
  const sent = avalonFormOddDays(ways, {}, { paid_on: "2027-02-05" }, new Map(), look);
  expect(avalonOddDayAsk(sent, null, look, "Save", { count: 3, what: "quotes" })).toMatchObject({
    title: "Feb 5 hasn't come yet.",
    detail: "Use this day anyway for 3 quotes?",
  });

  // A card's day comes where the company is, and then it stops saying that it hasn't.
  const days = [{ day: "2027-02-05", counts: true as const }];
  const card = (at: string, zone: string) => avalonCardOddDays(days, { now: Date.parse(at), zone });
  expect(card("2027-02-04T19:00:00Z", "America/Los_Angeles")).toBe(
    "Feb 5 hasn't come yet. It counts right away, not from that day.",
  );
  expect(card("2027-02-04T19:00:00Z", "Asia/Kolkata")).toBeNull();
});

it("asks once when an invoice's day is in another year than its number will say, with a day ahead in the same question", () => {
  const look = { now: Date.parse("2027-01-01T09:00:00Z"), zone: "Asia/Kolkata" };
  const issue = (number?: { year: string; starts: number }) => ({
    id: "issue",
    asks: [
      {
        name: "issued",
        label: "Issued on",
        type: { _tag: "date" as const, time: false },
        need: true,
        happened: { counts: true as const, ...(number === undefined ? {} : { number }) },
      },
    ],
  });
  const ask = (issued: string, form = issue({ year: "2026-27", starts: 4 }), agreed = "") =>
    avalonOddDayAsk(
      avalonFormOddDays(form, {}, { issued }, new Map(), look),
      agreed,
      look,
      "Issue",
    );

  const last = ask("2026-03-31")!;
  expect(last).toMatchObject({
    title: "Mar 31, 2026 is in 2025-26, but the number will say 2026-27.",
    detail: "Use this day anyway?",
    action: "Issue",
    cancel: "Change the day",
  });
  expect(ask("2026-03-31", undefined, last.key)).toBeNull();
  // The years agree, or the number says none.
  for (const day of ["2026-04-01", "2027-01-01"]) expect(ask(day)).toBeNull();
  expect(ask("2026-03-31", issue())).toBeNull();
  // Years that start in January are said as one.
  expect(ask("2026-12-31", issue({ year: "2027", starts: 1 }))!.title).toBe(
    "Dec 31, 2026 is in 2026, but the number will say 2027.",
  );

  const both = ask("2027-05-15")!;
  expect(both.title).toBe("May 15 hasn't come yet.");
  expect(both.detail).toBe(
    "May 15 is in 2027-28, but the number will say 2026-27. It counts right away, not from that day. Use this day anyway?",
  );

  // On an agent's card, where a day that has come since still says its years.
  const years = { day: "2025-26", number: "2026-27" };
  expect(avalonCardOddDays([{ day: "2026-03-31", years }], look)).toBe(last.title);
});
