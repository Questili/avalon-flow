import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { button, failure, failureText, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-failed",
  title: "Filing a document hits a concurrent change",
  covers: ["web.doc-file-dialog.banner-error", "phone.doc-file.problem"],
  open: { web: docWeb, phone: docPhone + " → File → Save" },
  rules: [failure("kin.docs.file", "changed")],
  steps: [...fileBrief, tap(button("Save"))],
  settle: { text: failureText("changed", "") },
});
