import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "invoice.new-bill-place",
  "The named invoice can pick a billing state",
  "money",
  "Karnataka",
  {
    steps: [
      tap("Add"),
      tap("Invoice"),
      tap("Bill someone else by name"),
      type("Bill to", "Marigold Weaving Workshop"),
      tap("More details"),
      tap("State"),
    ],
    covers: ["web.money-forms-invoice-expense-receipt-budget.popover-kin-gst-state-names-map"],
  },
);
