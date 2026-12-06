import { failure, moneyAmount, scene, tap, type } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.refused",
  "A partial payment is refused by the host",
  invoice,
  "This money request did not complete.",
  {
    rules: [failure("kin.work.recordPayment", "invalid_state")],
    phone: phoneInvoice + " → Record payment → enter 1200 → Record",
    steps: [
      tap("Record payment"),
      type("Amount received", "1200"),
      tap(`Record ${moneyAmount(120_000)} received`),
    ],
    covers: ["phone.entry.problem"],
  },
);
