import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-choose-project",
  title: "Filing a document shows the project choices",
  covers: ["web.doc-file-dialog.popover-no-project"],
  open: { web: docWeb, phone: docPhone + " → File → Project" },
  steps: [...fileBrief, tap("role:combobox:Project")],
  settle: { text: "role:option:No project" },
});
