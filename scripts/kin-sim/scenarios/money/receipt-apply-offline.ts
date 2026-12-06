import { disconnectedRead, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-offline",
  "Apply an advance: invoice list offline",
  morePage,
  "Couldn't load invoices",
  {
    rules: [
      plainMoney,
      receiptRows,
      disconnectedRead("kin.work.list", { list: "invoices", states: ["waiting"] }),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.invoices-failed-offline"],
  },
);
