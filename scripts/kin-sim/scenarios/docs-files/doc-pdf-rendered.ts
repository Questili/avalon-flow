import { docPhone, docWeb } from "./doc-fixtures.ts";
import { exportPdf } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-pdf-rendered",
  title: "A real PDF is generated and opens in the document reader",
  covers: [],
  open: { web: docWeb, phone: docPhone + " → actions → Export PDF" },
  steps: exportPdf,
  settle: { text: "css=article a[download]" },
});
