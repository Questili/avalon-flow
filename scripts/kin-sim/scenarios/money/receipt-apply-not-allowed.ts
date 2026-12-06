import { failure, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-not-allowed",
  "Apply an advance: invoice list not-allowed",
  morePage,
  "Couldn't load invoices",
  {
    rules: [
      plainMoney,
      receiptRows,
      failure("kin.work.list", "not_allowed", { list: "invoices", states: ["waiting"] }),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.invoices-failed-not-allowed"],
  },
);
