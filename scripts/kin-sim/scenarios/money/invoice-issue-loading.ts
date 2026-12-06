import { hang, scene, tap } from "./fixtures.ts";
import { asDraft, invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.issue-number-loading",
  "Issue invoice: checking the next invoice number",
  invoice,
  "Checking the next number…",
  {
    setup: asDraft(hang("kin.work.nextNumber")),
    phone: phoneInvoice + " → Issue invoice",
    steps: [tap("Issue invoice")],
    covers: [
      "web.invoice-actions-result.variant-asking-issue-invoice-issuetotal-null",
      "web.invoice-actions-result.variant-asking-issue-next-reading",
      "web.invoice-actions-result.loading-kin-invoices-readingnumber",
      "phone.invoice.issue-confirm",
    ],
  },
);
