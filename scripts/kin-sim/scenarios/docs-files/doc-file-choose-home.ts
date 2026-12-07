import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-choose-home",
  title: "Filing a document shows the home choices",
  covers: ["web.doc-file-dialog.popover"],
  open: { web: docWeb, phone: docPhone + " → File → Home" },
  steps: [...fileBrief, tap("role:combobox:Home")],
  settle: { text: "role:option:Company" },
});
