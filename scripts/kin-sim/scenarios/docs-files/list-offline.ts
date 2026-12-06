import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

const fault = "offline";

export default scenario({
  id: "docs-files.list-offline",
  title: "Docs list read: offline",
  covers: [
    "web.docs-list-search-hits.failed-kin-docs-loadfailed-2.offline",
    "phone.docs.list-failed-offline",
    "web.docs-list-search-hits.failed-shown-failed",
  ],
  open: { web: "docs", phone: "Home \u2192 Docs" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault)],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
