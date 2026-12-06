import { deviceRefused, plainMoney, scene, tap } from "./fixtures.ts";
import { morePage, receiptRows } from "./ledger-fixtures.ts";

export default scene(
  "receipts.apply-device-refused",
  "Apply an advance: invoice list device-refused",
  morePage,
  "Couldn't load invoices",
  {
    rules: [
      plainMoney,
      receiptRows,
      deviceRefused("kin.work.list", { list: "invoices", states: ["waiting"] }),
    ],
    phone: "Money → More in Money → Receipts → printed samples advance → Set against invoice",
    steps: [tap("Receipts"), tap("Set against invoice")],
    covers: ["phone.receipt-apply.invoices-failed-device-refused"],
  },
);
