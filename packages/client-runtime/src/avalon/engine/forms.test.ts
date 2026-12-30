import { expect, it } from "vite-plus/test";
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
