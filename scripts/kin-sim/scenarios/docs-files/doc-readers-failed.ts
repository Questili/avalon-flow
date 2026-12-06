import { briefDetailRule, docPhone, docWeb, readersFixture } from "./doc-fixtures.ts";
import { failure, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-readers-failed",
  title: "A refused audience change puts back the original readers",
  covers: ["web.doc-readers-row.failed-const-refused-asyncresult-isfailure-outcome"],
  open: { web: docWeb, phone: docPhone + " → Who can read this → Change → The team" },
  setup: async (sim) => {
    await sim.setRules([
      await briefDetailRule(sim, readersFixture),
      failure("kin.docs.readers", "refused"),
    ]);
  },
  steps: [tap('css=button[aria-label^="Who can read this:"]'), tap("The team")],
  settle: { text: "Couldn't change who reads this." },
});
