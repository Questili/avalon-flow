import { failure, scene, tap } from "./fixtures.ts";
import { asDraft, invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.issue-refused",
  "The host refuses to issue the draft",
  invoice,
  "Avalon Flow is unavailable.",
  {
    setup: asDraft(failure("kin.work.issue", "unavailable")),
    phone: phoneInvoice + " → Issue invoice → Issue",
    steps: [tap("Issue invoice"), tap("Issue")],
    covers: ["web.invoice-actions-result.banner-outline", "phone.invoice.action-notice"],
  },
);
