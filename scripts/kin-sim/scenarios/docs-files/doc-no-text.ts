import { briefDetailRule, docPhone, docWeb } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-no-text",
  title: "A document with no body text says so in the reader",
  covers: [
    "web.doc-reader.variant-doc-body-trim",
    "web.doc-reader.loading-doc-version-file-undefined",
  ],
  open: { web: docWeb, phone: docPhone },
  setup: async (sim) => {
    await sim.setRules([await briefDetailRule(sim, { body: "", outline: [] })]);
  },
  settle: { text: "This doc has no text yet." },
});
