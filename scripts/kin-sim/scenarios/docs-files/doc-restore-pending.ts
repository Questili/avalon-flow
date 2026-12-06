import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-restore-pending",
  title: "Restoring a version waits and disables repeat clicks",
  covers: ["web.doc-page.pending-2"],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Restore → Confirm" },
  setup: reviseBrief,
  rules: [rule("kin.docs.restore", { kind: "hang" })],
  steps: [tap(button("Restore this version")), tap("css=[role=alertdialog] button:last-of-type")],
  settle: { text: "Restoring…" },
});
