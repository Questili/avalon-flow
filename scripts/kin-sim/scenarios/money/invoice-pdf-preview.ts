import { scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.preview-ready",
  "Make PDF: the actual preview is ready, but not filed",
  invoice,
  "Download preview",
  {
    phone: phoneInvoice + " → More → Make its PDF → Preview",
    steps: [tap("More"), tap("Make its PDF"), tap("Preview")],
    covers: ["web.invoice-actions-result.variant-shown-null-2"],
  },
);
