import { scene, tap } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-table",
  "Invoices in tabular layout",
  invoiceList,
  "Retainer, Orbit Dental Care",
  {
    phone: phoneInvoices + " → Table",
    steps: [tap("Table")],
    covers: ["phone.list.table"],
  },
);
