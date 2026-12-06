import { hang, scene, tap } from "./fixtures.ts";
import { invoice, partPayment } from "./invoice-fixtures.ts";

export default scene(
  "payment.receipt-pending",
  "Make receipt is pending for a partial payment",
  invoice,
  "Make receipt",
  {
    setup: partPayment("unreceipted", hang("kin.work.makeReceipt")),
    steps: [tap("Make receipt")],
    covers: ["web.invoice-actions-result.pending-kin-invoices-makepdf-3"],
  },
);
