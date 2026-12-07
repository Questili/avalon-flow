import { scene } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-one",
  "A single seeded invoice",
  invoiceList,
  "Retainer, Orbit Dental Care",
  {
    phone: phoneInvoices,
    covers: [
      "phone.list.one",
      "phone.list.edit-permitted",
      "phone.list.invoice-client-line",
      "phone.list.money-line",
      "phone.list.search",
      "phone.list.tabs",
      "phone.list.header-figures",
      "phone.list.client-picker",
    ],
  },
);
