import { scene } from "./fixtures.ts";
import { invoiceList, invoiceRows, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-empty",
  "No invoice entries",
  invoiceList,
  "Nothing in Invoices yet",
  {
    setup: invoiceRows(0),
    phone: phoneInvoices,
    covers: ["phone.list.nothing"],
  },
);
