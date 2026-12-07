import { docPhone, docWeb } from "./doc-fixtures.ts";
import { resetGoal, saveGoal } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-edit-saved",
  title: "Saving a section creates a version and confirms the edit",
  covers: ["web.doc-page.toast-success-kin-docs-saved", "phone.doc.saved"],
  open: { web: docWeb, phone: docPhone + " → Goal → Change this → change text → Save" },
  setup: resetGoal,
  steps: saveGoal,
  settle: { text: "contains:Saved as version" },
});
