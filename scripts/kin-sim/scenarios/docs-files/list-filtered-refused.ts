import { pauseDocsRows } from "./doc-fixtures.ts";
import { button, tap, failure, failureText, scenario } from "./support.ts";

const fault = "refused";

export default scenario({
  id: "docs-files.list-filtered-refused",
  title: "Company Docs list read: refused",
  covers: ["web.docs-list-search-hits.failed-kin-docs-loadfailed.refused"],
  open: { web: "docs", phone: "Home → Docs → Company" },
  rules: [pauseDocsRows, failure("kin.docs.list", fault, { home: "company" })],
  steps: [tap(button("Company"))],
  settle: { text: failureText(fault, "Couldn't load docs") },
});
