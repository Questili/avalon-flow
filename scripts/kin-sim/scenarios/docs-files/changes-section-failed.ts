import { BRIEF, docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-section-failed",
  title: "The comparison frame reports an unreadable old version",
  covers: ["web.doc-changes.notice-kin-docs-changesfailed", "phone.doc-changes.gone-after-load"],
  open: { web: docWeb + "&changes=2", phone: docPhone + " → History → version 2 → See changes" },
  setup: reviseBrief,
  rules: [failure("kin.docs.get", "busy", { key: BRIEF, version: 1 })],
  settle: { text: "Couldn't load the changes" },
});
