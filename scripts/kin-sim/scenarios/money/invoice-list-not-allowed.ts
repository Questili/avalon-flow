import { failure, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-not-allowed",
  "Invoices list: not allowed",
  invoiceList,
  "This money request did not complete.",
  {
    rules: [failure(listMethod, "not_allowed", listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-not-allowed"],
  },
);
