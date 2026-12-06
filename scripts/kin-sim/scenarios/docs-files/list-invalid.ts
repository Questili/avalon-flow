import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.list-invalid",
  title: "Docs list read: invalid",
  covers: [
    "web.docs-list-search-hits.failed-kin-docs-loadfailed-2.invalid",
    "phone.docs.list-failed-invalid",
  ],
  open: { web: "docs", phone: "Home \u2192 Docs" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault)],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
