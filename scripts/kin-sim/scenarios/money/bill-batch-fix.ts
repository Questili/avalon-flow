import { scene, tap } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-fix",
  "An unreadable date in a scanned bill needs correction",
  batchRoute,
  "Fix and keep",
  {
    rules: [...batchRules("mixed")],
    phone: "Money → Scanned bills → simulated paper batch → Fix the Moss Paperworks bill",
    steps: [tap("Fix and keep")],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.variant-needs-has-key",
      "phone.bill-fix.ready",
    ],
  },
);
