import { folderRows, manyPapers } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.file-huge",
  title: "A folder with 160 long filenames",
  covers: [
    "web.files.empty-2.huge",
    "web.files.empty-kin-files-emptyfolder.huge",
    "phone.files.huge",
  ],
  open: { web: "files", phone: "Docs → Files" },
  rules: [folderRows(manyPapers)],
  settle: { text: manyPapers[0]!.name },
});
