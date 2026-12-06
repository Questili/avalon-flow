import { scene, tap } from "./fixtures.ts";
import { invoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.credit-note-menu",
  "Issued invoice: More offers a credit note",
  invoice,
  "Credit note",
  {
    steps: [tap("role:button:More")],
    covers: [
      "web.invoice-actions-result.menu",
      "web.invoice-actions-result.variant-can-make",
      "web.invoice-actions-result.variant-offerscreditnote",
      "web.invoice-actions-result.variant-can-void",
    ],
  },
);
