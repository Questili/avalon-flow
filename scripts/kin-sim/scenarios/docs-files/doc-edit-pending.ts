import { docPhone, docWeb } from "./doc-fixtures.ts";
import { resetGoal, saveGoal } from "./doc-interactions.ts";
import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-edit-pending",
  title: "Save awaits a reply and protects the text from repeats",
  covers: [
    "web.doc-page.pending-3",
    "web.doc-page.pending-kin-docs-cancel",
    "web.doc-page.pending-kin-docs-saving",
  ],
  open: { web: docWeb, phone: docPhone + " → Goal → Change this → change the text → Save" },
  setup: resetGoal,
  rules: [rule("kin.docs.editSection", { kind: "hang" })],
  steps: saveGoal,
  settle: { text: "role:button:Saving…" },
});
