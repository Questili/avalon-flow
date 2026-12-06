import { scene, tap, type } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.line-invalid",
  "Make PDF: an invoice line needs a valid rate",
  invoice,
  "Line 1: enter a rate like 25,000.",
  {
    phone: phoneInvoice + " → More → Make its PDF → Add line → type a description → Preview",
    steps: [
      tap("More"),
      tap("Make its PDF"),
      tap("Add line"),
      type("What, line 1", "Printing"),
      tap("Preview"),
    ],
    covers: ["web.invoice-actions-result.banner-error", "phone.invoice.lines-problem"],
  },
);
