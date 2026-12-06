import { failure, scene, tap, type } from "./fixtures.ts";

export default scene(
  "receipts.new-refused",
  "The host rejected an advance receipt",
  "money",
  "Avalon Flow is unavailable.",
  {
    rules: [failure("kin.work.makeReceipt", "unavailable")],
    phone: "Money → Add → New receipt → enter the amount → Make receipt",
    steps: [tap("Add"), tap("New receipt"), type("Amount", "1245"), tap("Make receipt")],
    covers: ["phone.receipt-new.problem"],
  },
);
