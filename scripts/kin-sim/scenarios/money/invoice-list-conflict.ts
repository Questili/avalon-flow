import { failure, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-conflict",
  "Invoices list: conflict",
  invoiceList,
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
  {
    rules: [failure(listMethod, "conflict", listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-conflict"],
  },
);
