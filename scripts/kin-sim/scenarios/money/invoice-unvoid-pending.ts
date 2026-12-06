import { hang, scene, tap } from "./fixtures.ts";
import { asVoided, invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.unvoid-pending",
  "Voided invoice: restoring it is still pending",
  invoice,
  "Undo void",
  {
    setup: asVoided(hang("kin.work.unvoid")),
    phone: phoneInvoice + " → Undo void",
    steps: [tap("Undo void")],
    covers: ["web.invoice-actions-result.pending-kin-invoices-unvoid"],
  },
);
