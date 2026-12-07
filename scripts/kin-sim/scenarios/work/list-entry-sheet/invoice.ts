import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.list-entry-sheet.invoice",
  webStateProof: { kind: "ordinary-state" },
  title: "The owner opens an issued invoice",
  covers: [
    "web.list-entry-sheet.variant-invoice-null",
    "web.list-entry-sheet.variant-invoice-null-2",
    "phone.task.kind-invoice",
  ],
  as: "owner",
  open: { web: "list/invoices?task=INV-1", phone: `${phoneWork}/INV-1` },
  marker: { button: "Record payment" },
});
