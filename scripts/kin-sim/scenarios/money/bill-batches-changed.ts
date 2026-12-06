import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-changed",
  "Bills added: changed upstream",
  "money?bills=true",
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
  {
    rules: [failure(billList, "conflict", { needsFirst: true })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed.changed"],
  },
);
