import { scene, tap, type } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "invoice.new-discard",
  "New invoice: asking before throwing away the draft",
  invoiceList,
  "Discard this invoice?",
  {
    phone: phoneInvoices + " → New invoice → type a description → Cancel",
    steps: [tap("New invoice"), type("What it's for", "Printed samples"), tap("Cancel")],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.dialog-kin-money-forms-discard-detail",
      "phone.invoice-new.discard",
    ],
  },
);
