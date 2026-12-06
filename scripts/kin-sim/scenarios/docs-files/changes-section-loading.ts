import { BRIEF, docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.changes-section-loading",
  title: "The comparison frame is ready while its old text loads",
  covers: ["web.doc-changes.loading", "phone.doc-changes.loading"],
  open: { web: docWeb + "&changes=2", phone: docPhone + " → History → version 2 → See changes" },
  setup: reviseBrief,
  rules: [rule("kin.docs.get", { kind: "hang" }, { key: BRIEF, version: 1 })],
  settle: { text: status("Loading changes") },
});
