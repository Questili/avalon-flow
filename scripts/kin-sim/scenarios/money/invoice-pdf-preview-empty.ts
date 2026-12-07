import { replace, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.preview-no-file",
  "Make PDF: the template produced no preview file",
  invoice,
  "Avalon Flow couldn't make the preview.",
  {
    rules: [
      replace(
        "kin.docs.render",
        {
          documents: [],
          number: null,
          draft: true,
          sensitive: true,
          preview: [],
        },
        { preview: true },
      ),
    ],
    phone: phoneInvoice + " → More → Make its PDF → Preview",
    steps: [tap("More"), tap("Make its PDF"), tap("Preview")],
    covers: [
      "web.invoice-actions-result.failed-failed",
      "web.invoice-actions-result.banner-error-kin-invoices-previewfailed",
    ],
  },
);
