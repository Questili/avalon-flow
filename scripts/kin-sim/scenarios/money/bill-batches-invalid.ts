import { billList, failure, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-invalid",
  "Bills added: invalid request",
  "money?bills=true",
  "This money request did not complete.",
  {
    rules: [failure(billList, "invalid_state", { needsFirst: true })],
    covers: ["web.money-add-bills.failed-kin-bills-loadfailed.invalid"],
  },
);
