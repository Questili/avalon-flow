import { busy, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-busy",
  "Advance receipt: busy",
  morePage,
  "Couldn't load invoices",
  {
    rules: [
      plainMoney,
      receiptRows,
      busy("kin.work.list", { list: "invoices", states: ["waiting"] }),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.invoices-failed-busy"],
  },
);
