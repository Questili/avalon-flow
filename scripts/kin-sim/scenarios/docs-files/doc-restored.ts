import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-restored",
  title: "A real restore adds a version and offers Undo",
  covers: ["web.doc-page.banner-success-kin-docs-restored", "phone.doc.restored"],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Restore → Confirm" },
  setup: reviseBrief,
  steps: [
    tap(button("Restore this version")),
    tap("css=[role=alertdialog] button[aria-busy=false]"),
  ],
  settle: { text: "contains:Restored. This is now version" },
});
