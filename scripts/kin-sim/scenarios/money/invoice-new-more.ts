import { scene, tap } from "./fixtures.ts";
import { invoiceList } from "./invoice-fixtures.ts";

export default scene(
  "invoice.new-more",
  "New invoice with optional notes and project expanded",
  invoiceList,
  "Kept with the invoice, not printed on it.",
  {
    steps: [tap("New invoice"), tap("More")],
    covers: ["web.money-forms-invoice-expense-receipt-budget.many-more-2"],
  },
);
