import { briefDetailRule, docPhone, docWeb, readersFixture } from "./doc-fixtures.ts";
import { rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-readers-pending",
  title: "A pending audience change displays the choice and disables the menu",
  covers: ["web.doc-readers-row.pending-kin-doc-readers-title"],
  open: { web: docWeb, phone: docPhone + " → Who can read this → Change → The team" },
  setup: async (sim) => {
    await sim.setRules([
      await briefDetailRule(sim, readersFixture),
      rule("kin.docs.readers", { kind: "hang" }),
    ]);
  },
  steps: [tap('css=button[aria-label^="Who can read this:"]'), tap("The team")],
  settle: { text: 'css=button[aria-label^="Who can read this:"]:disabled' },
});
