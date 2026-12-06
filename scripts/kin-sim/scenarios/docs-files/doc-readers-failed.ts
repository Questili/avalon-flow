import { briefDetailRule, docPhone, docWeb, readersFixture } from "./doc-fixtures.ts";
import { rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-readers-failed",
  title: "A refused audience change puts back the original readers",
  covers: ["web.doc-readers-row.failed-const-refused-asyncresult-isfailure-outcome"],
  open: { web: docWeb, phone: docPhone + " → Who can read this → Change → The team" },
  setup: async (sim) => {
    await sim.setRules([
      await briefDetailRule(sim, readersFixture),
      rule("kin.docs.readers", {
        kind: "fail",
        error: {
          _tag: "KinChatError",
          reason: "not_allowed",
          message: "Only the person writing this doc, or an owner, can change who reads it.",
        },
      }),
    ]);
  },
  steps: [tap('css=button[aria-label^="Who can read this:"]'), tap("The team")],
  settle: { text: "Couldn't change who reads this." },
});
