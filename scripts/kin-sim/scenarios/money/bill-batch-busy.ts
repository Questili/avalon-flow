import { billList, busy, scene } from "./fixtures.ts";

export default scene(
  "bills.batch-busy",
  "Bill batch: temporarily unavailable",
  "money?bills=sim-paper-week",
  "Couldn't load these bills. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [busy(billList, { batchId: "sim-paper-week" })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed-2.busy"],
  },
);
