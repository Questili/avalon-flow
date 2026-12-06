import { hang, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-loading",
  "Advance receipt: loading",
  morePage,
  "Loading invoices",
  {
    rules: [
      plainMoney,
      receiptRows,
      hang("kin.work.list", { list: "invoices", states: ["waiting"] }),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.loading"],
  },
);
