import { scene } from "./fixtures.ts";
import { withCredit } from "./invoice-credit-fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.credit-available",
  "An advance can be applied to this invoice",
  invoice,
  "Apply",
  {
    setup: withCredit,
    phone: phoneInvoice,
    covers: ["phone.invoice.credit-offer"],
  },
);
