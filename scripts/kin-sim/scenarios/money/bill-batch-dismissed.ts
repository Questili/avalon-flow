import { scene } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-dismissed",
  "All bills in this batch have been dismissed",
  batchRoute,
  "Nothing left here",
  {
    rules: [...batchRules("dismissed")],
    covers: ["web.money-add-bills.notice-kin-bills-alldismissed"],
  },
);
