import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.changes-loading",
  title: "The version comparison is waiting on its diff",
  covers: ["web.doc-page.loading-2", "phone.doc-changes.diff-loading"],
  open: { web: docWeb + "&changes=2", phone: docPhone + " → History → version 2 → See changes" },
  setup: reviseBrief,
  rules: [rule("kin.docs.diff", { kind: "hang" })],
  settle: { text: status("Loading changes") },
});
