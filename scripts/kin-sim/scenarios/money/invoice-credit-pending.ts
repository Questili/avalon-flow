import { hang, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";
import { creditOffer } from "./invoice-credit-fixtures.ts";

export default scene(
  "invoice.credit-applying",
  "Applying the advance is still pending",
  invoice,
  "Apply",
  {
    setup: creditOffer(hang("kin.work.makeReceipt")),
    phone: phoneInvoice + " → Apply → Confirm",
    steps: [tap("Apply"), tap("Apply")],
    covers: ["web.invoice-actions-result.pending-4"],
  },
);
