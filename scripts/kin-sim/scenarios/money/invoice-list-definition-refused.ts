import { failure, plainMoney, scene } from "./fixtures.ts";
import { archivedLists, definitions } from "./list-definition-fixtures.ts";

export default scene(
  "list.invoices-definition-refused",
  "Invoice list: the reader cannot see these lists",
  "money?list=invoices",
  "Lists aren't open to you",
  {
    rules: [plainMoney, failure(definitions, "not_allowed", archivedLists)],
    phone: "kin/:environmentId/:orgId/lists/invoices",
    covers: ["phone.list.only-owner"],
  },
);
