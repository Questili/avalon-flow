import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-failed",
  title: "Version comparison fails and offers Retry",
  covers: ["web.doc-page.notice-kin-docs-changesfailed", "phone.doc-changes.failed"],
  open: { web: docWeb + "&changes=2", phone: docPhone + " → History → version 2 → See changes" },
  setup: reviseBrief,
  rules: [failure("kin.docs.diff", "busy")],
  settle: { text: "Couldn't load the changes" },
});
