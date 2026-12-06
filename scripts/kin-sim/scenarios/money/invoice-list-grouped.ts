import { scene, tap } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-by-month",
  "Invoice figures grouped by month, with the billed subtotal",
  invoiceList,
  "November 2026",
  {
    phone: phoneInvoices + " → Group by → Month",
    steps: [tap("Group by"), tap("Month")],
    covers: ["phone.list.groups"],
  },
);
