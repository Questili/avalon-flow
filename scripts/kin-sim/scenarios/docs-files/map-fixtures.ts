import { docsPage, pauseDocsRows } from "./doc-fixtures.ts";
import { rule } from "./support.ts";

export const emptyTasks = rule(
  "kin.work.list",
  {
    kind: "replace",
    value: { records: [], total: 0, nextCursor: null, seq: 800, asOf: docsPage.asOf },
  },
  { limit: 100 },
);

export const emptyMapDocs = [
  pauseDocsRows,
  rule("kin.docs.list", { kind: "replace", value: docsPage }),
];
