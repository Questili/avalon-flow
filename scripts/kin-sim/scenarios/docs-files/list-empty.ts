import { docsPage, pauseDocsRows } from "./doc-fixtures.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.list-empty",
  title: "Empty Company Docs shelf",
  covers: ["web.docs-list-search-hits.notice-kin-docs-nomatch", "phone.docs.none"],
  open: { web: "docs", phone: "Home → Docs → Company" },
  rules: [
    pauseDocsRows,
    rule("kin.docs.list", { kind: "replace", value: docsPage }, { home: "company" }),
  ],
  steps: [tap(button("Company"))],
  settle: { text: "No docs yet" },
});
