import { docPhone, docWeb } from "./doc-fixtures.ts";
import { exportPdf } from "./doc-interactions.ts";
import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-pdf-failed",
  title: "Refused PDF export shows error above the source document",
  covers: ["web.doc-page.banner-error"],
  open: { web: docWeb, phone: docPhone + " → actions → Export PDF" },
  rules: [failure("kin.docs.render", "busy")],
  steps: exportPdf,
  settle: { text: "contains:Couldn't make the PDF" },
});
