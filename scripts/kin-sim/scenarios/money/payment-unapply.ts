import { moneyAmount, scene, tap } from "./fixtures.ts";
import { invoice, partPayment, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.unapply-credit",
  "Earlier advance was applied; it can be put back",
  invoice,
  `Un-apply the ${moneyAmount(120_000)} credit?`,
  {
    setup: partPayment("credit"),
    phone: phoneInvoice + " → Payments → Un-apply",
    steps: [tap("Un-apply")],
    covers: ["web.invoice-actions-result.variant-canunapply", "phone.invoice.payments-confirm"],
  },
);
