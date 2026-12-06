import { failure, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-invalid",
  "Invoices list: invalid",
  invoiceList,
  "This money request did not complete.",
  {
    rules: [failure(listMethod, "invalid_state", listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-invalid"],
  },
);
