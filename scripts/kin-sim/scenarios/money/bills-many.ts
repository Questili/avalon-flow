import { scene } from "./fixtures.ts";
import { batchRules } from "./bill-fixtures.ts";

export default scene(
  "bills.batches-many",
  "Many scanned-bill batches with an earlier page open",
  "money?bills=true",
  "Earlier bills",
  {
    rules: [...batchRules("many")],
    steps: [{ do: "tap", target: "role:button:Earlier bills" }],
    webProof: {
      witness: [
        { target: "role:button:Earlier bills", scroll: true },
        { target: "css:ul > li:nth-child(51) button", scroll: true },
      ],
    },
    covers: ["web.money-add-bills.many-state-more"],
  },
);
