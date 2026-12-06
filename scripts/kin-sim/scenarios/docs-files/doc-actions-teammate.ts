import { docPhone, docWeb } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-actions-teammate",
  title: "A teammate can suggest a change to a shared brief",
  as: "teammate",
  covers: ["web.doc-reader.variant-change-by-agent"],
  open: { web: docWeb, phone: docPhone + " → actions" },
  steps: [tap(button("Doc actions"))],
  settle: { text: "role:menuitem:Suggest a change" },
});
