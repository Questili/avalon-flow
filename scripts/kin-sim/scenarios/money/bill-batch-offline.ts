import { billList, disconnectedRead, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-offline",
  "Bill batch: request defect",
  "money?bills=sim-paper-week",
  "Couldn't load these bills. Check your connection to the server and try again.",
  {
    rules: [disconnectedRead(billList, { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed-2.offline"],
  },
);
