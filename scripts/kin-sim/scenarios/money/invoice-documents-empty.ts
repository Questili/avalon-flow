import { scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.documents-empty",
  "No billable PDF has been filed yet",
  invoice,
  "No PDF made yet.",
  {
    phone: phoneInvoice + " → Details",
    steps: [tap("Details")],
    covers: ["web.invoice-actions-result.empty-props-invoice-documents-length-0"],
  },
);
