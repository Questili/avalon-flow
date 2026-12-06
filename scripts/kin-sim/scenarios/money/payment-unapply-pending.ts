import { hang, scene, tap } from "./fixtures.ts";
import { invoice, partPayment, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.unapply-pending",
  "Returning an applied amount to its advance is still pending",
  invoice,
  "Un-apply",
  {
    setup: partPayment("credit", hang("kin.work.unapplyCredit")),
    phone: phoneInvoice + " → Payments → Un-apply → Confirm",
    steps: [tap("Un-apply"), tap("Un-apply")],
    covers: ["web.invoice-actions-result.pending-6"],
  },
);
