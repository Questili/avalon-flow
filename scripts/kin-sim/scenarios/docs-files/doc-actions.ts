import { docPhone, docWeb } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-actions",
  title: "The co-owner can open history and export",
  as: "co-owner",
  covers: ["web.doc-reader.menu-2", "phone.doc.render-allowed"],
  open: { web: docWeb, phone: docPhone + " → actions" },
  steps: [tap(button("Doc actions"))],
  settle: { text: "role:menuitem:Export PDF" },
});
