import { failure, scene, tap } from "./fixtures.ts";
import { asDraft, invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.issue-refused",
  "The host refuses to issue the draft",
  invoice,
  "This money request did not complete.",
  {
    setup: asDraft(failure("kin.work.issue", "not_allowed")),
    phone: phoneInvoice + " → Issue invoice → Issue",
    steps: [tap("Issue invoice"), tap("Issue")],
    covers: ["web.invoice-actions-result.banner-outline", "phone.invoice.action-notice"],
  },
);
