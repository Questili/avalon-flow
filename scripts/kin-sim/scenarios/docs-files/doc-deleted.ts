import { briefDetailRule, docPhone, docWeb } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-deleted",
  title: "Deleted document still reads and offers Restore",
  covers: ["web.doc-page.banner-warning-kin-docs-deletedbanner", "web.doc-page.role-maydelete"],
  open: { web: docWeb, phone: docPhone + " from a saved link after deletion" },
  setup: async (sim) => {
    await sim.setRules([await briefDetailRule(sim, { archived: true, deletable: true })]);
  },
  settle: { text: "This doc is deleted. Restore brings it back as it was." },
});
