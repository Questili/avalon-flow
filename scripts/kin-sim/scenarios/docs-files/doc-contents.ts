import { docPhone, docWeb } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-contents",
  title: "Contents shows the clinic brief's headings",
  covers: ["web.doc-reader.menu"],
  open: { web: docWeb, phone: docPhone + " → Contents" },
  steps: [tap(button("Contents"))],
  settle: { text: "role:menuitem:Goal" },
});
