import { moneyAmount, scene, tap } from "./fixtures.ts";
import { withCredit } from "./invoice-credit-fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.credit-confirm",
  "Confirm whether to apply the advance",
  invoice,
  `${moneyAmount(4_600_000)} stays owed.`,
  {
    setup: withCredit,
    phone: phoneInvoice + " → Apply",
    steps: [tap("Apply")],
    covers: ["phone.invoice.credit-confirm"],
  },
);
