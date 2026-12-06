import { hang, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.lines-loading",
  "Make PDF: template ready, waiting for invoice lines",
  invoice,
  "Lines…",
  {
    rules: [hang("kin.work.entryLines")],
    phone: phoneInvoice + " → More → Make its PDF",
    steps: [tap("More"), tap("Make its PDF")],
    covers: ["web.invoice-actions-result.loading-kin-lines-title", "phone.invoice.lines-loading"],
  },
);
