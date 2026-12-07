import { briefDetailRule, docPhone, docWeb } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-company",
  title: "Company document explains its inherited team audience",
  covers: ["web.doc-page.variant-doc-company-true"],
  open: { web: docWeb, phone: docPhone },
  setup: async (sim) => {
    await sim.setRules([await briefDetailRule(sim, { company: true, sensitive: false })]);
  },
  settle: { text: "contains:Everyone on the team" },
});
