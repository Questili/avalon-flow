import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-gone",
  "Bills added: a missing list",
  "money?bills=true",
  "That isn't there any more.",
  {
    rules: [failure(billList, "not_found", { needsFirst: true })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed.gone"],
  },
);
