// oxlint-disable effecttsgo/global-date -- Fixtures count due days from a fixed day.
import { AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_MONEY_FORMS,
  avalonExpenseChoices,
  avalonExpenseDraft,
  avalonExpenseInput,
  avalonExpenseTyped,
  avalonPersonChoices,
  avalonInvoiceBeforeTax,
  avalonInvoiceBillsByName,
  avalonInvoiceDraft,
  avalonInvoiceDueChoices,
  avalonInvoiceInput,
  avalonInvoiceTax,
  avalonInvoiceTaxText,
  avalonInvoiceTyped,
  avalonLineTax,
} from "./avalonMoneyForms.ts";
import { AVALON_LINES } from "./avalonMoneyAnswers.ts";
import { AVALON_BILL_TO } from "./avalonBillTo.ts";
import { AVALON_GSTIN_WRONG } from "./avalonWorkForms.ts";

const orgId = AvalonOrgId.make("org");
const acme = AvalonRecordKey.make("CL-1");
const line = (description: string, quantity: string, rate: string, taxRate = "") => ({
  description,
  sac: "",
  quantity,
  unit: "",
  rate,
  taxRate,
});
const options = { currency: "INR", gst: true, clientRequestId: "form-1" };

describe("an invoice typed by hand", () => {
  it("is sent only with a client, what it's for and a line, and India's rate only in India", () => {
    const empty = avalonInvoiceDraft();
    expect(avalonInvoiceInput(orgId, empty, options)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.client,
    });
    const forAcme = avalonInvoiceDraft(acme);
    expect(avalonInvoiceInput(orgId, { ...forAcme, title: "  " }, options)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.what,
    });
    const titled = { ...forAcme, title: " November   design " };
    expect(avalonInvoiceInput(orgId, titled, options)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.noLines,
    });
    const filled = { ...titled, lines: [line("Design", "2", "10,000")], dueOn: "2026-12-12" };
    expect(avalonInvoiceInput(orgId, { ...filled, gstRate: "eighteen" }, options)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.gstRate,
    });
    expect(avalonInvoiceInput(orgId, { ...filled, gstRate: "5" }, options)).toEqual({
      ok: true,
      input: {
        orgId,
        client: acme,
        title: "November design",
        lines: [{ description: "Design", sac: null, quantity: "2", rate: "₹10,000.00" }],
        gstRate: "5",
        dueOn: "2026-12-12",
        clientRequestId: "form-1",
      },
    });
    // A project with a client bills that client when none was picked, as the form says.
    const retainer = AvalonRecordKey.make("P-2");
    const forProject = { ...filled, party: null, project: retainer, gstRate: "5" };
    expect(
      avalonInvoiceInput(orgId, forProject, { ...options, projectClient: acme }),
    ).toMatchObject({
      ok: true,
      input: { client: acme, project: retainer },
    });
    // Elsewhere the company's own tax applies, so no rate is sent however it reads.
    const abroad = avalonInvoiceInput(
      orgId,
      { ...filled, gstRate: "eighteen", lines: [line("Design", "1", "£400")] },
      { ...options, currency: "GBP", gst: false },
    );
    expect(abroad.ok && abroad.input).toMatchObject({ lines: [{ rate: "£400.00" }] });
    expect(abroad.ok && "gstRate" in abroad.input).toBe(false);
    // A line's own tax rate is sent only when given (0 for no tax); a bad one fails with badTax.
    const perLine = avalonInvoiceInput(
      orgId,
      {
        ...filled,
        lines: [line("Consulting", "10", "£120"), line("Manual", "1", "£40", "0")],
      },
      { ...options, currency: "GBP", gst: false },
    );
    expect(perLine).toMatchObject({
      ok: true,
      input: {
        lines: [
          { description: "Consulting", rate: "£120.00" },
          { description: "Manual", rate: "£40.00", taxRate: "0" },
        ],
      },
    });
    expect(perLine.ok && "taxRate" in perLine.input.lines[0]!).toBe(false);
    expect(
      avalonInvoiceInput(
        orgId,
        { ...filled, lines: [line("Consulting", "1", "£120", "120")] },
        { ...options, currency: "GBP", gst: false },
      ),
    ).toEqual({ ok: false, problem: "Line 1: enter the tax rate as a number, or 0 for no tax." });
    expect(avalonInvoiceTyped({ ...forAcme, lines: [line("", "1", "", "0")] }, forAcme)).toBe(true);
  });

  it("bills a client, or a typed name with only the details given, as the form shows it", () => {
    const filled = {
      ...avalonInvoiceDraft(acme),
      title: "Saturday workshop",
      lines: [line("Workshop", "1", "12,000")],
    };
    const shape = (draft: typeof filled, byName: boolean) => {
      const checked = avalonInvoiceInput(orgId, draft, { ...options, byName });
      return checked.ok
        ? { client: checked.input.client, billTo: checked.input.billTo }
        : checked.problem;
    };
    // A client: today's payload, whatever was typed under a name.
    const typed = { ...filled, billTo: { ...filled.billTo, name: "Asha Rao" } };
    expect(shape(typed, false)).toEqual({ client: acme, billTo: undefined });
    // A typed name with no details sends the name alone; blank details are left out, not empty.
    expect(shape({ ...typed, billTo: { ...typed.billTo, email: "  " } }, true)).toEqual({
      client: undefined,
      billTo: { name: "Asha Rao" },
    });
    const detailed = {
      ...typed,
      billTo: {
        name: " Asha Rao ",
        address: "4 Mill Lane, Pune",
        taxNumber: "27ABCDE1234F1Z5",
        place: "Maharashtra",
        email: "asha@example.com",
      },
    };
    expect(shape(detailed, true)).toEqual({
      client: undefined,
      billTo: {
        name: "Asha Rao",
        address: "4 Mill Lane, Pune",
        taxNumber: "27ABCDE1234F1Z5",
        place: "Maharashtra",
        email: "asha@example.com",
      },
    });
    // In India the tax number is a GSTIN: spaced or lower case it goes as one, else the form asks.
    const india = (taxNumber: string) =>
      avalonInvoiceInput(
        orgId,
        { ...detailed, billTo: { ...detailed.billTo, taxNumber } },
        { ...options, byName: true, india: true },
      );
    expect(india(" 27abcde1234f1z5 ")).toMatchObject({
      ok: true,
      input: { billTo: { taxNumber: "27ABCDE1234F1Z5" } },
    });
    expect(india("GSTIN 27ABCDE1234F1Z5")).toEqual({ ok: false, problem: AVALON_GSTIN_WRONG });
    // Nobody named: the form says so before sending, client picked or not.
    expect(shape({ ...detailed, billTo: { ...detailed.billTo, name: " " } }, true)).toBe(
      AVALON_BILL_TO.noName,
    );
    expect(
      avalonInvoiceTyped({ ...avalonInvoiceDraft(), billTo: typed.billTo }, avalonInvoiceDraft()),
    ).toBe(true);
  });

  it("bills by name always with Clients off, never for a project with a client", () => {
    const on = { clientsOn: true, offered: true, projectClient: null };
    expect(avalonInvoiceBillsByName({ byName: false }, on)).toBe(false);
    expect(avalonInvoiceBillsByName({ byName: true }, on)).toBe(true);
    // Clients off: no picker at all, so the name fields, whatever was chosen.
    expect(avalonInvoiceBillsByName({ byName: false }, { ...on, clientsOn: false })).toBe(true);
    // The project bills its client; an older host takes no name.
    expect(avalonInvoiceBillsByName({ byName: true }, { ...on, projectClient: "C-2" })).toBe(false);
    expect(avalonInvoiceBillsByName({ byName: true }, { ...on, offered: false })).toBe(false);
  });

  it("asks before closing only when something was typed, not for the client it opened with", () => {
    const opened = avalonInvoiceDraft(acme);
    expect(avalonInvoiceTyped(opened, opened)).toBe(false);
    expect(avalonInvoiceTyped({ ...opened, party: null }, opened)).toBe(true);
    expect(avalonInvoiceTyped({ ...opened, lines: [line("", "1", "500")] }, opened)).toBe(true);
    expect(avalonInvoiceTyped({ ...opened, lines: [] }, opened)).toBe(false);
  });

  it("says the tax Company details sets: GST by GSTIN in India, else the company's one tax", () => {
    const profile = { country: "IN", homeCurrency: "INR", gstin: null, tax: null } as const;
    expect(avalonInvoiceTax(profile)).toEqual({ _tag: "gst", registered: false });
    expect(avalonInvoiceTaxText(avalonInvoiceTax(profile))).toBe(
      AVALON_MONEY_FORMS.invoice.noGstin,
    );
    const { country: _country, ...before } = { ...profile, gstin: "29AAAAA1111A1Z5" };
    expect(avalonInvoiceTax(before)).toEqual({
      _tag: "gst",
      registered: true,
    });
    const uk = { country: "GB", homeCurrency: "GBP", gstin: null } as const;
    const vat = avalonInvoiceTax({ ...uk, tax: { name: "VAT", rate: "20", pricesInclude: false } });
    expect(avalonInvoiceTaxText(vat)).toBe(
      "VAT at 20% is added to the lines, as Company details says.",
    );
    expect(
      avalonInvoiceTax({ ...uk, tax: { name: "VAT", rate: null, pricesInclude: null } }),
    ).toEqual({ _tag: "none" });
    expect(avalonInvoiceTax({ ...uk, country: null, tax: null })).toEqual({ _tag: "none" });
    expect(avalonLineTax(avalonInvoiceTax(profile))).toEqual({ show: false, note: null });
    expect(avalonLineTax(avalonInvoiceTax({ ...uk, tax: null, taxRegistered: false }))).toEqual({
      show: false,
      note: null,
    });
    expect(avalonLineTax(vat)).toEqual({ show: true, defaultRate: "20" });
    for (const [rate, placeholder, hint] of [
      ["12", "12", "Tax %: leave empty for 12%, 0 for no tax."],
      [null, "", "Tax %: leave empty for the invoice's usual rate, 0 for no tax."],
    ] as const) {
      const lineTax = avalonLineTax(avalonInvoiceTax(before), { gstRate: rate });
      expect(lineTax).toEqual({ show: true, defaultRate: placeholder });
      expect(lineTax.show && AVALON_LINES.taxDetail(lineTax.defaultRate)).toBe(hint);
    }
    expect(avalonLineTax(vat, { clientAccountsForTax: true })).toEqual({
      show: false,
      note: AVALON_LINES.clientAccounts,
    });
    expect(avalonLineTax(avalonInvoiceTax({ ...uk, tax: null }))).toEqual({
      show: true,
      defaultRate: null,
    });
  });

  it("adds the lines up before tax as the template does, each rounded half up", () => {
    expect(avalonInvoiceBeforeTax([line("Design", "2", "10,000")], "INR")).toBe(
      "The lines come to ₹20,000.00 before tax.",
    );
    expect(
      avalonInvoiceBeforeTax([line("Hours", "1.5", "333.33"), line("Call", "1", "")], "INR"),
    ).toBe("The lines come to ₹500.00 before tax.");
    expect(avalonInvoiceBeforeTax([line("Design", "1", "$10")], "INR")).toBeNull();
    expect(avalonInvoiceBeforeTax([line("Design", "1", "")], "INR")).toBeNull();
  });

  it("offers due days on the usual terms from today", () => {
    expect(
      avalonInvoiceDueChoices("2026-11-21", new Date(2026, 10, 21, 12)).map((one) => one.day),
    ).toEqual(["2026-11-28", "2026-12-06", "2026-12-21", "2027-01-05", "2027-01-20"]);
  });
});

describe("an expense typed by hand", () => {
  it("is sent with what it was, an amount in its own currency and the day it was paid", () => {
    const draft = avalonExpenseDraft("2026-11-21");
    const send = { currency: "INR", clientRequestId: "form-1" };
    expect(avalonExpenseInput(orgId, draft, send)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.expenseWhat,
    });
    const named = { ...draft, title: "Courier" };
    expect(avalonExpenseInput(orgId, { ...named, amount: "lots" }, send)).toEqual({
      ok: false,
      problem: AVALON_MONEY_FORMS.problem.amount,
    });
    expect(
      avalonExpenseInput(
        orgId,
        { ...named, amount: "$12.50", vendor: " Invented  Couriers ", receipt: "att-1" },
        send,
      ),
    ).toEqual({
      ok: true,
      input: {
        orgId,
        title: "Courier",
        amount: { minor: 1_250, currency: "USD" },
        paidOn: "2026-11-21",
        vendor: "Invented Couriers",
        receipt: ["att-1"],
        clientRequestId: "form-1",
      },
    });
    expect(avalonExpenseInput(orgId, { ...named, amount: "-$5" }, send)).toMatchObject({
      ok: true,
      input: { amount: { minor: -500, currency: "USD" } },
    });
    expect(avalonExpenseTyped(draft, draft)).toBe(false);
    expect(avalonExpenseTyped({ ...draft, paidOn: "2026-11-20" }, draft)).toBe(true);
    // A partner who paid it themselves goes as who funded it; left empty, the company did.
    const funded = avalonExpenseInput(orgId, { ...named, amount: "12", fundedBy: "meera" }, send);
    expect(funded.ok && funded.input.fundedBy).toBe("meera");
    expect(avalonExpenseTyped({ ...draft, fundedBy: "meera" }, draft)).toBe(true);
    // A currency picked takes a plain number; left alone, it is the company's.
    expect(
      avalonExpenseInput(orgId, { ...named, amount: "49", currency: "USD" }, send),
    ).toMatchObject({
      ok: true,
      input: { amount: { minor: 4_900, currency: "USD" } },
    });
    expect(avalonExpenseInput(orgId, { ...named, amount: "49" }, send)).toMatchObject({
      ok: true,
      input: { amount: { minor: 4_900, currency: "INR" } },
    });
    expect(avalonExpenseTyped({ ...draft, currency: "USD" }, draft)).toBe(true);
  });

  it("offers only people, and only on a list that has Funded by, as who funded an expense", () => {
    const people = new Map([
      ["zoya", "Zoya"],
      ["meera", "Meera"],
    ]);
    expect(avalonExpenseChoices(null, people).fundedBy).toEqual([
      { value: "meera", label: "Meera" },
      { value: "zoya", label: "Zoya" },
    ]);
    // An Expenses list with no room for Funded by says so in a line, and offers no picker.
    const full = {
      fields: Array.from({ length: 20 }, (_, n) => ({ key: `extra${n}`, retired: false })),
      categories: [],
    } as unknown as Parameters<typeof avalonExpenseChoices>[0];
    expect(avalonExpenseChoices(full, people)).toMatchObject({
      fundedBy: [],
      fundedByNote: AVALON_MONEY_FORMS.expense.fundedByNoRoom,
    });
    expect(
      avalonPersonChoices("fundedBy", [{ value: "person:meera" }, { value: "agent:finance" }]),
    ).toEqual([{ value: "person:meera" }]);
    expect(avalonPersonChoices("paidBy", [{ value: "agent:finance" }])).toEqual([
      { value: "agent:finance" },
    ]);
  });

  it("offers no categories before the Expenses list exists, which the first one makes", () => {
    expect(avalonExpenseChoices(null)).toEqual({
      fundedByNote: null,
      fundedBy: [],
      categories: [],
      paidWith: [],
      receipt: true,
      first: true,
    });
  });
});
