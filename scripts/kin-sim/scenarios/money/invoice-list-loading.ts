import { hang, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-loading",
  "Invoices list: entry page not yet received",
  invoiceList,
  "Loading entries",
  {
    rules: [hang(listMethod, listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-loading"],
  },
);
