import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.list-refused-device",
  title: "Docs list read: refused device",
  covers: [
    "web.docs-list-search-hits.failed-kin-docs-loadfailed-2.refused-device",
    "phone.docs.list-failed-device-refused",
  ],
  open: { web: "docs", phone: "Home \u2192 Docs" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault)],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
