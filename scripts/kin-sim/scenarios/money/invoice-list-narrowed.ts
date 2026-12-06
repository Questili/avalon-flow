import { scene, tap, type } from "./fixtures.ts";
import { invoiceList, phoneInvoices } from "./invoice-fixtures.ts";

export default scene(
  "list.invoices-client-narrowed",
  "Invoice list filtered to Orbit Dental, with a clear control",
  invoiceList,
  "Orbit Dental Care. Clear",
  {
    phone: phoneInvoices + " → Filters → Client → Orbit Dental Care",
    steps: [tap("Client"), type("Client", "Orbit"), tap("Orbit Dental Care")],
    covers: ["phone.list.narrowed"],
  },
);
