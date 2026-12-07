import { hang, scene, tap } from "./fixtures.ts";
import { invoice, partPayment } from "./invoice-fixtures.ts";

export default scene(
  "payment.take-back-pending",
  "Take back a payment is pending",
  invoice,
  "Take back",
  {
    setup: partPayment("unreceipted", hang("kin.work.voidPayment")),
    steps: [tap("Take back"), tap("Take back")],
    covers: ["web.invoice-actions-result.pending-kin-lists-entry-takeback"],
  },
);
