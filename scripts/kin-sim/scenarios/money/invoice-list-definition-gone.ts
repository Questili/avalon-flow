import { scene } from "./fixtures.ts";
import { invoiceDefinition } from "./list-definition-fixtures.ts";

export default scene(
  "list.invoices-definition-gone",
  "Invoice list: the list is absent from the host definitions",
  "money?list=invoices",
  "This list isn't here",
  {
    phone: "kin/:environmentId/:orgId/lists/invoices",
    setup: invoiceDefinition("hidden"),
    covers: ["phone.list.list-gone"],
  },
);
