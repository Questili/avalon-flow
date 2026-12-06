import { scene } from "./fixtures.ts";
import { batchRules } from "./bill-fixtures.ts";

export default scene(
  "bills.batches-many",
  "Many scanned-bill batches with earlier bills available",
  "money?bills=true",
  "Earlier bills",
  {
    rules: [...batchRules("many")],
    covers: ["web.money-add-bills.many-state-more"],
  },
);
