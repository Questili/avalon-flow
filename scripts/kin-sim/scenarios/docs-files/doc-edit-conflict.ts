import { docPhone, docWeb } from "./doc-fixtures.ts";
import { resetGoal, saveGoal } from "./doc-interactions.ts";
import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-edit-conflict",
  title: "A concurrent edit refuses Save and retains the draft text",
  covers: ["web.doc-page.banner-error-2", "phone.doc.edit-problem"],
  open: { web: docWeb, phone: docPhone + " → Goal → Change this → change the text → Save" },
  setup: resetGoal,
  rules: [failure("kin.docs.editSection", "changed")],
  steps: saveGoal,
  settle: { text: "contains:This section changed since you opened it" },
});
