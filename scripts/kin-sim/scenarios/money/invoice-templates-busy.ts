import { busy, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.templates-busy",
  "Make PDF: template read failed",
  invoice,
  "Couldn't load your templates",
  {
    rules: [busy("kin.docs.recipes")],
    phone: phoneInvoice + " → More → Make its PDF",
    steps: [tap("More"), tap("Make its PDF")],
    covers: [
      "web.invoice-actions-result.banner-error-kin-templates-loadfailed",
      "phone.invoice.templates-failed-busy",
    ],
  },
);
