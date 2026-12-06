import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.list-busy",
  title: "Docs list read: busy",
  covers: [
    "web.docs-list-search-hits.failed-kin-docs-loadfailed-2.busy",
    "phone.docs.list-failed-busy",
  ],
  open: { web: "docs", phone: "Home \u2192 Docs" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault)],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
