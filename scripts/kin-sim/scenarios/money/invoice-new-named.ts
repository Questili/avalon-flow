import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "invoice.new-bill-by-name",
  "Bill to a typed name rather than a client record",
  "money",
  "More details",
  {
    steps: [
      tap("Add"),
      tap("Invoice"),
      tap("Bill someone else by name"),
      type("Bill to", "Marigold Weaving Workshop"),
    ],
    covers: ["web.money-forms-invoice-expense-receipt-budget.variant-byname"],
  },
);
