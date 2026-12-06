import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-invalid",
  "Bill batch: invalid request",
  "money?bills=sim-paper-week",
  "This money request did not complete.",
  {
    rules: [failure(billList, "invalid_state", { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed-2.invalid"],
  },
);
