import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-ready",
  title: "File a document under a home, project and kind",
  covers: [
    "web.doc-page.variant-filing-doc-null",
    "web.doc-file-dialog.dialog",
    "web.doc-file-dialog.dialog-kin-doc-homes-filetitle",
    "phone.doc-file.ready",
    "phone.doc.file-allowed",
    "phone.docs.file-allowed",
  ],
  open: { web: docWeb, phone: docPhone + " → File" },
  steps: fileBrief,
  settle: { text: "role:heading:File this doc" },
});
