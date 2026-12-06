import { trashRows } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.trash-empty",
  title: "Empty Trash explains its 30-day retention",
  covers: [
    "web.files.empty-canempty-items-length-0",
    "web.files.empty",
    "web.files.empty-kin-files-emptytrashview",
    "phone.files.trash-empty",
  ],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [trashRows([])],
  settle: { text: "Trash is empty" },
});
