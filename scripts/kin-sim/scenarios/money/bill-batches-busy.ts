import { billList, busy, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-busy",
  "Bills added: temporarily unavailable",
  "money?bills=true",
  "Couldn't load these bills. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [busy(billList, { needsFirst: true })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed.busy"],
  },
);
