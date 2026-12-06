import { hang, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.preview-pending",
  "Make PDF: the preview request has not finished",
  invoice,
  "Making a preview…",
  {
    rules: [hang("kin.docs.render")],
    phone: phoneInvoice + " → More → Make its PDF → Preview",
    steps: [tap("More"), tap("Make its PDF"), tap("Preview")],
    covers: [
      "web.invoice-actions-result.pending-kin-invoices-makepdf-2",
      "web.invoice-actions-result.loading-kin-invoices-previewing",
      "web.invoice-actions-result.pending-kin-work-copy-cancel",
      "web.invoice-actions-result.pending-kin-invoices-preview",
    ],
  },
);
