import { scene } from "./fixtures.ts";
import { asDraft, invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.draft",
  "Draft invoice: it can be issued but cannot take a payment",
  invoice,
  "Issuing gives it the next INV number and makes it owed. Nothing is sent.",
  {
    setup: asDraft(),
    phone: phoneInvoice,
    covers: [
      "web.invoice-actions-result.variant-can-issue",
      "phone.invoice.actions",
      "phone.invoice.figures",
    ],
  },
);
