import { scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.void-confirm",
  "Void invoice: confirmation before the number stops counting",
  invoice,
  "Void this invoice?",
  {
    phone: phoneInvoice + " → More → Void",
    steps: [tap("More"), tap("Void")],
    covers: [
      "web.invoice-actions-result.dialog-kin-invoices-voidtitle",
      "phone.invoice.void-confirm",
    ],
  },
);
