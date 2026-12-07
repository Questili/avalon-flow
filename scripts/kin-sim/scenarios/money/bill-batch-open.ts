import { scene } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-review",
  "A batch with read and unreadable PDF bills",
  batchRoute,
  "Keep all that read cleanly",
  {
    rules: [...batchRules("mixed")],
    covers: [
      "web.money-add-bills.variant-actions-allowed",
      "web.money-add-bills.variant-view-asfile",
    ],
  },
);
