import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-pending",
  title: "Pending filing disables both Save and Cancel",
  covers: ["web.doc-file-dialog.pending-cancel", "web.doc-file-dialog.pending-save"],
  open: { web: docWeb, phone: docPhone + " → File → Save" },
  rules: [rule("kin.docs.file", { kind: "hang" })],
  steps: [...fileBrief, tap(button("Save"))],
  settle: { text: "css=[role=dialog] button[type=submit][aria-busy=true]" },
});
