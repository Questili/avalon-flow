import { scene, tap } from "./fixtures.ts";
import { invoiceHistory } from "./invoice-credit-fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.documents-one",
  "The invoice links to its filed PDF",
  invoice,
  "December retainer, issued PDF copy 1",
  {
    setup: invoiceHistory(1),
    phone: phoneInvoice + " → Documents",
    steps: [tap("Details")],
    covers: [
      "web.invoice-actions-result.empty-props-invoice-documents-length-0.one",
      "phone.invoice.documents",
    ],
  },
);
