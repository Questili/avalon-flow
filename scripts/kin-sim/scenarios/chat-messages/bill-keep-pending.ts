import { billBatch } from "./bill-batch.ts";
import { hold } from "./fixtures.ts";

const keep = "Keep all 2 that read cleanly";
export default billBatch("bill-keep-pending", "Keeping the two readable bills is pending", {
  covers: ["web.chat-cards.pending"],
  rules: [hold("bill-keep-hung", "kin.bills.keepRead")],
  steps: [
    { do: "tap", target: keep },
    { do: "wait", target: `busy:${keep}` },
  ],
  settle: { text: "The total is covered by a crease." },
});
