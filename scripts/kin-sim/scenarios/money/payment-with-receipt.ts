import { scene } from "./fixtures.ts";
import { invoice, partPayment, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "payment.receipted",
  "Part payment with its own receipt PDF",
  invoice,
  "RCT-SIM-050",
  {
    setup: partPayment("receipt"),
    phone: phoneInvoice,
    covers: ["web.invoice-actions-result.variant-receipt-tag-ready", "phone.invoice.payments"],
  },
);
