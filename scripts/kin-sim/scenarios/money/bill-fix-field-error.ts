import { batchRoute, batchRules } from "./bill-fixtures.ts";
import { scene, tap } from "./fixtures.ts";

export default scene(
  "bills.fix-date-required",
  "A bill cannot be kept without its date",
  batchRoute,
  "Enter the date.",
  {
    rules: [...batchRules("mixed")],
    phone: "Money → Scanned bills → simulated paper batch → Fix Moss Paperworks → Keep",
    steps: [tap("Fix and keep"), tap("Keep")],
    covers: ["phone.bill-fix.field-error"],
  },
);
