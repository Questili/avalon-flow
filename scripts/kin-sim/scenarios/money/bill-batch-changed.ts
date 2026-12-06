import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-changed",
  "Bill batch: changed upstream",
  "money?bills=sim-paper-week",
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
  {
    rules: [failure(billList, "conflict", { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed-2.changed"],
  },
);
