import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-diff",
  title: "Version comparison highlights a heading change and revised text",
  covers: [
    "web.doc-changes.variant-run-mark-same",
    "web.doc-changes.variant-change-block-heading",
    "web.doc-changes.variant-part-type-shown",
    "phone.doc-changes.diff",
  ],
  open: { web: docWeb + "&changes=2", phone: docPhone + " → History → version 2 → See changes" },
  setup: reviseBrief,
  settle: { text: "contains:Patients can opt in to email" },
});
