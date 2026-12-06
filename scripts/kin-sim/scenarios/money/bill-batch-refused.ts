import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-refused",
  "Bill batch: the host refuses the batch",
  "money?bills=sim-paper-week",
  "Bills are for the owners",
  {
    rules: [failure(billList, "not_allowed", { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.notice-kin-bills-onlyowner-2"],
  },
);
