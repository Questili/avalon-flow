import { docsPage, pauseDocsRows } from "./doc-fixtures.ts";
import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.list-search-no-match",
  title: "A Docs text search matches no document",
  covers: ["web.docs-list-search-hits.notice-kin-docs-nomatch", "phone.docs.no-match"],
  open: { web: "docs", phone: "Home → Docs → Search docs → type quillmaker" },
  rules: [
    pauseDocsRows,
    rule("kin.docs.list", { kind: "replace", value: docsPage }, { text: "quillmaker" }),
    rule("kin.search", {
      kind: "replace",
      value: { hits: [], indexed: true, asOf: docsPage.asOf },
    }),
  ],
  steps: [type("role:searchbox:Search docs", "quillmaker")],
  settle: { text: "No doc says that" },
});
