import { scene } from "./fixtures.ts";
import { invoiceList, invoiceRows, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-huge",
  "The first page of 300 invoices, with Show more",
  invoiceList,
  "Showing 50 of 300",
  {
    setup: invoiceRows(300),
    phone: phoneInvoices,
    covers: ["phone.list.huge", "phone.list.show-more"],
  },
);
