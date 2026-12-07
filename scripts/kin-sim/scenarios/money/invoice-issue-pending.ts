import { hang, scene, tap } from "./fixtures.ts";
import { asDraft, invoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.issue-pending",
  "Issue invoice: confirmation submitted, answer pending",
  invoice,
  "Issue invoice",
  {
    setup: asDraft(hang("kin.work.issue")),
    steps: [tap("Issue invoice"), tap("Issue")],
    covers: [
      "web.invoice-actions-result.pending-kin-invoice-page-issue",
      "web.invoice-actions-result.pending-kin-invoice-page-more",
    ],
  },
);
