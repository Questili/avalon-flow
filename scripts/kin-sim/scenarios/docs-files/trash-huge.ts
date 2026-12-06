import { manyPapers, trashRows } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.trash-huge",
  title: "Trash with 160 long file names and restore actions",
  covers: [
    "web.files.empty-canempty-items-length-0.huge",
    "web.files.empty.huge",
    "web.files.empty-kin-files-emptytrashview.huge",
  ],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [trashRows(manyPapers)],
  settle: { text: manyPapers[0]!.name },
});
