import { BRIEF_TITLE, briefRows, pauseDocsRows } from "./doc-fixtures.ts";
import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.list-one",
  title: "One document in the library",
  covers: [
    "phone.docs.one",
    "web.docs-list-search-hits.variant-item-type-whatwesell",
    "web.docs-list-search-hits.variant-item-lists-true-onask-null",
  ],
  open: { web: "docs", phone: "Home → Docs" },
  setup: async (sim) => {
    const { list, brief } = await briefRows(sim);
    await sim.setRules([
      pauseDocsRows,
      rule(
        "kin.docs.list",
        { kind: "replace", value: { ...list, docs: [brief], total: 1, nextCursor: null } },
        { files: false },
      ),
    ]);
  },
  settle: { text: BRIEF_TITLE },
});
