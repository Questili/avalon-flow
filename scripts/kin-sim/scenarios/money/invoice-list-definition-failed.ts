import { busy, plainMoney, scene } from "./fixtures.ts";
import { archivedLists, definitions } from "./list-definition-fixtures.ts";

export default scene(
  "list.invoices-definition-failed",
  "Invoice list: could not load the list definitions",
  "money?list=invoices",
  "Couldn't load your lists",
  {
    rules: [plainMoney, busy(definitions, archivedLists)],
    phone: "kin/:environmentId/:orgId/lists/invoices",
    covers: ["phone.list.lists-failed"],
  },
);
