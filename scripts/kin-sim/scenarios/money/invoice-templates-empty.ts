import { replace, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.templates-empty",
  "Make PDF: there is no invoice template",
  invoice,
  "No invoice template yet. Ask an agent to set one up.",
  {
    rules: [replace("kin.docs.recipes", { recipes: [] })],
    phone: phoneInvoice + " → More → Make its PDF",
    steps: [tap("More"), tap("Make its PDF")],
    covers: ["phone.invoice.templates-none"],
  },
);
