import { batchRoute, batchRules } from "./bill-fixtures.ts";
import { scene, tap, type } from "./fixtures.ts";

export default scene(
  "bills.fix-discard",
  "Cancel asks before discarding bill edits",
  batchRoute,
  "Discard this expense?",
  {
    rules: [...batchRules("mixed")],
    phone:
      "Money → Scanned bills → simulated paper batch → Fix Moss Paperworks → change amount → Close",
    steps: [tap("Fix and keep"), type("Amount", "400"), tap("Cancel")],
    covers: ["phone.bill-fix.discard"],
  },
);
