import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-refused",
  "Bills added: the host refuses the list",
  "money?bills=true",
  "Bills are for the owners",
  {
    rules: [failure(billList, "not_allowed", { needsFirst: true })],
    covers: ["web.money-add-bills.notice-kin-bills-onlyowner"],
  },
);
