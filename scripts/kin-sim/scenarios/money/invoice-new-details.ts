import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "invoice.new-billing-details",
  "Bill to a named customer with address, tax number, state and email",
  "money",
  "State",
  {
    steps: [
      tap("Add"),
      tap("Invoice"),
      tap("Bill someone else by name"),
      type("Bill to", "Marigold Weaving Workshop"),
      tap("More details"),
    ],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.many-more",
      "web.money-forms-invoice-expense-receipt-budget.variant-props-india",
    ],
  },
);
