import { docsPage } from "./doc-fixtures.ts";
import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.search-results-empty",
  title: "Work search returns no results and names the query",
  covers: ["web.docs-list-search-hits.notice-results"],
  open: { web: "docs?open=search", phone: "Docs → Search → type quillmaker" },
  rules: [
    rule("kin.search", {
      kind: "replace",
      value: { hits: [], indexed: true, asOf: docsPage.asOf },
    }),
  ],
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "quillmaker")],
  settle: { text: "Nothing found" },
});
