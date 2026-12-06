import { pauseDocsRows } from "./doc-fixtures.ts";
import { button, rule, scenario, status, tap } from "./support.ts";

export default scenario({
  id: "docs-files.list-loading",
  title: "Company Docs waits for the first list page",
  covers: ["web.docs-list-search-hits.loading-kin-docs-loadfailed", "phone.docs.loading"],
  open: { web: "docs", phone: "Home → Docs → Company" },
  rules: [pauseDocsRows, rule("kin.docs.list", { kind: "hang" }, { home: "company" })],
  steps: [tap(button("Company"))],
  settle: { text: status("Loading docs") },
});
