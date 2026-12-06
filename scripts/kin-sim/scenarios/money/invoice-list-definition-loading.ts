import { hang, plainMoney, scene } from "./fixtures.ts";
import { archivedLists, definitions } from "./list-definition-fixtures.ts";

export default scene(
  "list.invoices-definition-loading",
  "Invoice list: waiting for its definition",
  "money?list=invoices",
  "Loading list",
  {
    rules: [plainMoney, hang(definitions, archivedLists)],
    phone: "kin/:environmentId/:orgId/lists/invoices",
    covers: ["phone.list.loading"],
  },
);
