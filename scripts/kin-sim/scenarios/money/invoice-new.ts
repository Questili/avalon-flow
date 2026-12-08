import { scene, tap } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "invoice.new",
  "New invoice from Money, before any changes",
  invoiceList,
  "Saving makes a draft: it isn't numbered or owed until you issue it.",
  {
    phone: phoneInvoices + " → New invoice",
    steps: [tap("New invoice")],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.dialog",
      "web.money-forms-invoice-expense-receipt-budget.dialog-2",
      "phone.invoice-new.ready",
      "phone.list.new-invoice",
    ],
  },
);
