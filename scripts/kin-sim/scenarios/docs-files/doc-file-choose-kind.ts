import { docPhone, docWeb } from "./doc-fixtures.ts";
import { fileBrief } from "./doc-interactions.ts";
import { scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-file-choose-kind",
  title: "Filing a document shows the kind choices",
  covers: ["web.doc-file-dialog.popover-kin-doc-kinds-map"],
  open: { web: docWeb, phone: docPhone + " → File → Kind" },
  steps: [...fileBrief, tap("role:combobox:Kind")],
  settle: { text: "role:option:Spec" },
});
