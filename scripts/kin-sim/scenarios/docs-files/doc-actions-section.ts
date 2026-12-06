import { docPhone, docWeb } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-actions-section",
  title: "Section menu offers actions for the selected heading",
  covers: ["web.doc-reader.menu-4", "web.doc-reader.variant-change-by-hand-props-onedit-null"],
  open: { web: docWeb, phone: docPhone + " → Goal → actions" },
  steps: [tap(button("Section actions"))],
  settle: { text: "role:menuitem:Change this" },
});
