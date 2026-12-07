import { billList, hang, scene } from "./fixtures.ts";

export default scene(
  "bills.batches-loading",
  "Bills added: waiting for batches",
  "money?bills=true",
  "Loading bills",
  {
    rules: [hang(billList, { needsFirst: true })],
    covers: [
      "web.money-add-bills.loading-props-batchid-null",
      "web.money-add-bills.loading",
      "web.money-add-bills.loading-state-loading",
    ],
  },
);
