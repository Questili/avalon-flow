import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { button, failure, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-failed",
  title: "The host is unavailable while filing a document",
  covers: ["web.doc-file-dialog.banner-error", "phone.doc-file.problem"],
  open: { web: docWeb, phone: docPhone + " → File → Save" },
  rules: [failure("kin.docs.file", "busy")],
  steps: [...fileBrief, tap(button("Save"))],
  settle: { text: "contains:Avalon Flow isn't answering right now." },
});
