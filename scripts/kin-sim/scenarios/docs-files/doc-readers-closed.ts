import { briefDetailRule, docPhone, docWeb, readersFixture } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-readers-closed",
  title: "A draft explains who currently reads it",
  covers: ["phone.doc-readers.closed"],
  open: { web: docWeb, phone: docPhone },
  setup: async (sim) => {
    await sim.setRules([await briefDetailRule(sim, readersFixture)]);
  },
  settle: { text: "Who can read this" },
});
