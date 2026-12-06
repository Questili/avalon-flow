import { docPhone, docWeb } from "./doc-fixtures.ts";
import { exportPdf } from "./doc-interactions.ts";
import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-pdf-pending",
  title: "Export PDF holds the reader with a progress notification",
  covers: ["web.doc-page.toast-loading-kin-docs-exportingpdf"],
  open: { web: docWeb, phone: docPhone + " → actions → Export PDF" },
  rules: [rule("kin.docs.render", { kind: "hang" })],
  steps: exportPdf,
  settle: { text: "Making the PDF…" },
});
