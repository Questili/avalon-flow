import { hang, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptsRead } from "./ledger-fixtures.ts";

export default scene(
  "receipts.loading",
  "Waiting for the receipt list",
  morePage,
  "Loading receipts",
  {
    rules: [plainMoney, hang(receiptsRead)],
    phone: "Money → More in Money → Receipts",
    steps: [tap("Receipts")],
    covers: ["phone.receipts.loading"],
  },
);
