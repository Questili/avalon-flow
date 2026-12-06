import { busy, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptsRead } from "./ledger-fixtures.ts";

export default scene(
  "receipts.busy",
  "The receipt list did not load",
  morePage,
  "Couldn't load receipts. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [plainMoney, busy(receiptsRead)],
    phone: "Money → More in Money → Receipts",
    steps: [tap("Receipts")],
    covers: ["phone.receipts.receipts-failed-busy"],
  },
);
