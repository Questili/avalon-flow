import { hang, scene, tap } from "./fixtures.ts";
import { invoice, partPayment, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.undo-split-pending",
  "Undoing a statement payment split is still pending",
  invoice,
  "Undo: B-28",
  {
    setup: partPayment("split", hang("kin.work.undoCreditPayment")),
    phone: phoneInvoice + " → Payments → Undo the split → Confirm",
    steps: [tap("Undo: B-28"), tap("Undo")],
    covers: ["web.invoice-actions-result.pending-5"],
  },
);
