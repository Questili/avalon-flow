import { failure, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.preview-refused",
  "Make PDF: the host refuses to create the preview",
  invoice,
  "This money request did not complete.",
  {
    rules: [failure("kin.docs.render", "not_allowed")],
    phone: phoneInvoice + " → More → Make its PDF → Preview",
    steps: [tap("More"), tap("Make its PDF"), tap("Preview")],
    covers: ["web.invoice-actions-result.banner-outline", "phone.invoice.make-failed"],
  },
);
