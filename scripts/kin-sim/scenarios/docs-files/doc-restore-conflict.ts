import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { button, failure, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-restore-conflict",
  title: "Restoring an old version loses a race with another edit",
  covers: [
    "web.doc-page.banner-error",
    "phone.doc.restore-problem",
    "phone.doc-history.restore-problem",
  ],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Restore → Confirm" },
  setup: reviseBrief,
  rules: [failure("kin.docs.restore", "changed")],
  steps: [
    tap(button("Restore this version")),
    tap("css=[role=alertdialog] button[aria-busy=false]"),
  ],
  settle: { text: "partial=An agent changed this doc while you were reading." },
});
