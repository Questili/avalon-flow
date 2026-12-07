import { scene } from "./fixtures.ts";
import { invoiceDefinition } from "./list-definition-fixtures.ts";

export default scene(
  "list.invoices-definition-archived",
  "Invoice list: records remain after the list is put away",
  "money?list=invoices",
  "Put away. It stops taking new entries. Nothing is deleted, and you can bring it back here in its settings.",
  {
    phone: "kin/:environmentId/:orgId/lists/invoices",
    setup: invoiceDefinition("archived"),
    covers: ["phone.list.archived"],
  },
);
