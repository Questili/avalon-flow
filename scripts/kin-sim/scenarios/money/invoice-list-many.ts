import { scene } from "./fixtures.ts";
import { invoiceList, invoiceRows, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-many",
  "The invoices list with 12 realistic rows",
  invoiceList,
  "Studio printing order 1",
  {
    setup: invoiceRows(12),
    phone: phoneInvoices,
    covers: ["phone.list.many"],
  },
);
