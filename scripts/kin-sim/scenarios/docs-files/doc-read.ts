import { docPhone, docWeb } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-read",
  title: "The seeded clinic brief in its reader",
  as: "lead",
  covers: [
    "web.doc-page.variant-inpane",
    "web.doc-page.loading-comparing-undefined",
    "web.doc-page.badge-outline-kin-doc-kind-labels",
    "web.doc-page.variant-props-canfile",
    "web.doc-reader.variant-kindochascontents-doc-outline",
    "web.doc-reader.variant-piece-type-text",
    "phone.doc.read",
  ],
  open: { web: docWeb, phone: docPhone },
  settle: { text: "css=article h2" },
});
