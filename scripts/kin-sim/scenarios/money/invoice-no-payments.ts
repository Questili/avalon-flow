import { scene } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.no-payments",
  "Issued invoice with no payments yet",
  invoice,
  "No payments yet.",
  {
    phone: phoneInvoice,
    covers: [
      "web.invoice-actions-result.empty-invoice-payments-length-0",
      "phone.entry.body",
      "phone.entry.can-pay",
      "phone.invoice.payments",
    ],
  },
);
