import { plainMoney, replace, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-none",
  "Advance receipt: none",
  morePage,
  "This client has no open invoice to set it against.",
  {
    rules: [
      plainMoney,
      receiptRows,
      replace(
        "kin.work.list",
        { records: [], total: 0, seq: 0, nextCursor: null, asOf: "2026-12-01T18:29:59.999Z" },
        { list: "invoices", states: ["waiting"] },
      ),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.none"],
  },
);
