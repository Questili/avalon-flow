import { scene, tap } from "./fixtures.ts";
import { invoice, partPayment, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.undo-split-confirm",
  "Undo a statement payment split across invoices",
  invoice,
  "Undo everything B-28 paid?",
  {
    setup: partPayment("split"),
    phone: phoneInvoice + " → Payments → Undo the split",
    steps: [tap("Undo: B-28")],
    covers: ["web.invoice-actions-result.variant-canundosplit"],
  },
);
