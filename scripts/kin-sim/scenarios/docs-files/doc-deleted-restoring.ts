import { briefDetailRule, docPhone, docWeb } from "./doc-fixtures.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-deleted-restoring",
  title: "Restoring a deleted document holds the Restore button",
  covers: ["web.doc-page.pending-kin-docs-restoreddoc"],
  open: { web: docWeb, phone: docPhone + " from a saved link after deletion → Restore" },
  setup: async (sim) => {
    await sim.setRules([
      await briefDetailRule(sim, { archived: true, deletable: true }),
      rule("kin.docs.delete", { kind: "hang" }, { deleted: false }),
    ]);
  },
  steps: [tap(button("Restore"))],
  settle: { text: button("Restoring…") },
});
