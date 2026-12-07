import { busy, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-busy",
  "Invoices list: busy",
  invoiceList,
  "Couldn't load this list. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [busy(listMethod, listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-busy"],
  },
);
