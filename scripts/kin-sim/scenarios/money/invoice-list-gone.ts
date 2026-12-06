import { failure, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-gone",
  "Invoices list: gone",
  invoiceList,
  "That isn't there any more.",
  {
    rules: [failure(listMethod, "not_found", listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-gone"],
  },
);
