import { docPhone, docWeb } from "./doc-fixtures.ts";
import { editGoal } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-edit",
  title: "Edit one document section by hand",
  covers: ["web.doc-page.dialog", "web.doc-page.dialog-kin-docs-editing", "phone.doc.editing"],
  open: { web: docWeb, phone: docPhone + " → Goal → Change this" },
  steps: editGoal,
  settle: { text: "role:heading:Changing Goal" },
});
