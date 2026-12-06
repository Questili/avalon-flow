import { hang, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.templates-loading",
  "Make PDF: templates are still loading",
  invoice,
  "Loading templates…",
  {
    rules: [hang("kin.docs.recipes")],
    phone: phoneInvoice + " → More → Make its PDF",
    steps: [tap("More"), tap("Make its PDF")],
    covers: [
      "web.invoice-actions-result.sheet-kin-invoices-makepdf",
      "web.invoice-actions-result.loading-recipes-state-tag-loading",
      "web.invoice-actions-result.loading-loading-templates",
      "phone.invoice.templates-loading",
    ],
  },
);
