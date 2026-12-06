import { briefDetailRule, docPhone, docWeb, readersFixture } from "./doc-fixtures.ts";
import { scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-readers-menu",
  title: "A draft reader menu shows the three sharing choices",
  covers: ["web.doc-readers-row.menu", "phone.doc-readers.open", "phone.doc.readers"],
  open: { web: docWeb, phone: docPhone + " → Who can read this → Change" },
  setup: async (sim) => {
    await sim.setRules([await briefDetailRule(sim, readersFixture)]);
  },
  steps: [tap('css=button[aria-label^="Who can read this:"]')],
  settle: { text: "The team" },
});
