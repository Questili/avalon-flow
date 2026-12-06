import { scene } from "./fixtures.ts";
import { invoiceHistory } from "./invoice-credit-fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.sent",
  "One sent history line against an issued invoice",
  invoice,
  "Sent to accounts+1@orbitdental.example on Tue, Dec 1",
  {
    setup: invoiceHistory(1),
    phone: phoneInvoice,
    covers: [
      "web.invoice-actions-result.empty-props-invoice-sent-length-0.one",
      "phone.invoice.sent",
    ],
  },
);
