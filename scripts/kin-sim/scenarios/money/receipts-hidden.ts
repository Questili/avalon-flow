import { plainMoney, replace, scene } from "./fixtures.ts";
import { morePage, receiptsRead } from "./ledger-fixtures.ts";

export default scene(
  "receipts.empty-fold-hidden",
  "Money More omits Receipts before the first one",
  morePage,
  "Upload a statement",
  {
    rules: [plainMoney, replace(receiptsRead, { receipts: [] })],
    phone: "Money → More in Money",
    covers: ["phone.receipts.hidden"],
  },
);
