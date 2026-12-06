import { pauseDocsRows } from "./doc-fixtures.ts";
import { button, tap, failure, failureText, scenario } from "./support.ts";

const fault = "gone";

export default scenario({
  id: "docs-files.list-filtered-gone",
  title: "Company Docs list read: gone",
  covers: ["web.docs-list-search-hits.failed-kin-docs-loadfailed.gone"],
  open: { web: "docs", phone: "Home → Docs → Company" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault, { home: "company" })],
  steps: [tap(button("Company"))],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
