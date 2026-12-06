import { scene, tap } from "./fixtures.ts";

export default scene(
  "receipts.new",
  "Make a receipt for an advance",
  "money",
  "For money received before an invoice, such as an advance.",
  {
    phone: "Money → Add → New receipt",
    steps: [tap("Add"), tap("New receipt")],
    covers: ["phone.receipt-new.ready"],
  },
);
