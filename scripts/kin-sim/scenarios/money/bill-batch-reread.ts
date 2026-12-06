import { hang, scene, tap } from "./fixtures.ts";
import { batchRules, batchRoute } from "./bill-fixtures.ts";

export default scene(
  "bills.batch-read-again-pending",
  "Reading the unreadable bill again is pending",
  batchRoute,
  "Read the unread one again",
  {
    rules: [...batchRules("mixed"), hang("kin.bills.readAgain")],
    steps: [tap("Read the unread one again")],
    covers: ["web.money-add-bills.pending-kin-bills-readunreadagain"],
  },
);
