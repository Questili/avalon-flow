import { failure, scene, tap } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-keep-failed",
  "The server refused to keep the scanned bills",
  batchRoute,
  "Avalon Flow is unavailable.",
  {
    rules: [...batchRules("mixed"), failure("kin.bills.keepRead", "unavailable")],
    steps: [tap("Keep all that read cleanly")],
    covers: ["web.money-add-bills.failed-actions-problem-key-all"],
  },
);
