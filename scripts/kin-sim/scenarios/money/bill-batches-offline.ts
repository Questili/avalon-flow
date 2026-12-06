import { billList, disconnectedRead, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-offline",
  "Bills added: request defect",
  "money?bills=true",
  "Couldn't load these bills. Check your connection to the server and try again.",
  {
    rules: [disconnectedRead(billList, { needsFirst: true })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed.offline"],
  },
);
