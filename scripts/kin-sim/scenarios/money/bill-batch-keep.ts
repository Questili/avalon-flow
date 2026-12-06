import { hang, scene, tap } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-keep-pending",
  "The requested keep-all is still pending",
  batchRoute,
  "Keep all that read cleanly",
  {
    rules: [...batchRules("mixed"), hang("kin.bills.keepRead")],
    steps: [tap("Keep all that read cleanly")],
    covers: ["web.money-add-bills.pending-kin-bills-keepall"],
  },
);
