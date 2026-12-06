import { batchRoute, batchRules } from "./bill-fixtures.ts";
import { failure, scene, tap, type } from "./fixtures.ts";

export default scene(
  "bills.fix-save-refused",
  "A corrected bill is refused and the form stays open",
  batchRoute,
  "This money request did not complete.",
  {
    rules: [...batchRules("mixed"), failure("kin.bills.keepEntered", "invalid_state")],
    phone:
      "Money → Scanned bills → simulated paper batch → Fix Moss Paperworks → enter Dec 1 → Keep",
    steps: [tap("Fix and keep"), type("Date Needed", "2026-12-01"), tap("Keep")],
    covers: ["phone.bill-fix.problem"],
  },
);
