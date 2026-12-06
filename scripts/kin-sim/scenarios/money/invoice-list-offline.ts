import { disconnectedRead, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-offline",
  "Invoices list: offline",
  invoiceList,
  "Couldn't load this list. Check your connection to the server and try again.",
  {
    rules: [disconnectedRead(listMethod, listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-offline"],
  },
);
