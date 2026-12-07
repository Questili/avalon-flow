import { billList, hang, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-loading",
  "Bill batch: waiting for bills",
  "money?bills=sim-paper-week",
  "Loading bills",
  {
    rules: [hang(billList, { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.loading-state-tag-loading"],
  },
);
