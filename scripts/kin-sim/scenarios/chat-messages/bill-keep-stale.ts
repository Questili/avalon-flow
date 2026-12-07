import { billBatch } from "./bill-batch.ts";
import { phone } from "./fixtures.ts";

export default billBatch("bill-keep-stale", "Keep is disabled after the batch snapshot changed", {
  covers: phone("card.bill-batch.stale-keep"),
  rules: [
    {
      id: "bill-batch-snapshot-changed",
      match: { method: "kin.bills.keepRead" },
      action: {
        kind: "fail",
        error: {
          _tag: "KinBillsKeepReadChanged",
          message: "A bill was re-read from a better scan.",
        },
      },
    },
  ],
  steps: [{ do: "tap", target: "Keep all 2 that read cleanly" }],
  settle: { text: "These bills changed since this card was drawn: look again." },
});
