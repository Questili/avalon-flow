import { deviceRefused, scene } from "./fixtures.ts";
import { invoiceList, listMatch, listMethod, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-device-refused",
  "Invoices list: device refused",
  invoiceList,
  "This device isn't allowed to do that.",
  {
    rules: [deviceRefused(listMethod, listMatch)],
    phone: phoneInvoices,
    covers: ["phone.list.entries-failed-device-refused"],
  },
);
