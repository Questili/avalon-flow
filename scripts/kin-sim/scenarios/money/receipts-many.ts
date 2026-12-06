import { plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.many",
  "Receipts: unapplied, applied and voided",
  morePage,
  "Not set against an invoice yet",
  {
    rules: [plainMoney, receiptRows],
    phone: "Money → More in Money → Receipts",
    steps: [tap("Receipts")],
    covers: ["phone.receipts.many"],
  },
);
