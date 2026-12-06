import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

const fault = "refused";

export default scenario({
  id: "docs-files.list-refused",
  title: "Docs list read: refused",
  covers: [
    "web.docs-list-search-hits.failed-kin-docs-loadfailed-2.refused",
    "phone.docs.list-failed-not-allowed",
  ],
  open: { web: "docs", phone: "Home \u2192 Docs" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault)],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
