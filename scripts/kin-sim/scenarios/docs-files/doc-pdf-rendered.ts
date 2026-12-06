import { docPhone, docWeb } from "./doc-fixtures.ts";
import { exportPdf } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-pdf-rendered",
  title: "A real PDF is generated and opens in the document reader",
  covers: [
    "web.doc-page.variant-unfiled",
    "web.doc-page.badge-warning-kin-doc-homes-unfiled",
    "web.doc-reader.variant-doc-body-trim",
  ],
  open: { web: docWeb, phone: docPhone + " → actions → Export PDF" },
  steps: exportPdf,
  settle: { text: "css=article a[download]" },
});
