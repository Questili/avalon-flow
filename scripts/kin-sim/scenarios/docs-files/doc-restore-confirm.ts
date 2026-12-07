import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-restore-confirm",
  title: "Restoring a version asks for confirmation",
  covers: ["web.doc-page.dialog-kin-docs-restoredetail"],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Restore" },
  setup: reviseBrief,
  steps: [tap(button("Restore this version"))],
  settle: { text: "role:heading:Restore version 1?" },
});
