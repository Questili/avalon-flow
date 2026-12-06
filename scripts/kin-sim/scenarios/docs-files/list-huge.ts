import { briefRows, pauseDocsRows } from "./doc-fixtures.ts";
import { rule, scenario } from "./support.ts";

const longTitle = (index: number) =>
  `${String(index + 1).padStart(3, "0")} — Starlit Archive catalogue and programme notes for all the winter reading rooms with the final round of corrections`;

export default scenario({
  id: "docs-files.list-huge",
  title: "A busy Docs shelf with 160 long titles",
  covers: ["phone.docs.huge", "phone.docs.many"],
  open: { web: "docs", phone: "Home → Docs" },
  setup: async (sim) => {
    const { list, brief } = await briefRows(sim);
    const docs = Array.from({ length: 160 }, (_, index) => ({
      ...brief,
      key: "D-" + (1000 + index),
      recordId: "rec_" + index.toString(16).padStart(24, "0"),
      title: longTitle(index),
    }));
    await sim.setRules([
      pauseDocsRows,
      rule(
        "kin.docs.list",
        { kind: "replace", value: { ...list, docs, total: docs.length, nextCursor: null } },
        { files: false },
      ),
    ]);
  },
  settle: { text: longTitle(0) },
});
