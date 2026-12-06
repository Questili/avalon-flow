import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-contents",
  title: "Contents shows the headings of the original clinic brief",
  covers: ["web.doc-reader.menu"],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Contents" },
  setup: reviseBrief,
  steps: [tap(button("Contents"))],
  settle: { text: "role:menuitem:Goal" },
});
