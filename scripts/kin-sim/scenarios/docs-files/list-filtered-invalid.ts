import { pauseDocsRows } from "./doc-fixtures.ts";
import { button, tap, failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.list-filtered-invalid",
  title: "Company Docs list read: invalid",
  covers: ["web.docs-list-search-hits.failed-kin-docs-loadfailed.invalid"],
  open: { web: "docs", phone: "Home → Docs → Company" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault, { home: "company" })],
  steps: [tap(button("Company"))],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
