import { folderRows } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.file-teammate-empty",
  title: "A teammate sees an empty folder with their own controls",
  as: "teammate",
  covers: [],
  open: { web: "files", phone: "Docs → Files as a teammate" },
  rules: [folderRows([])],
  settle: { text: "This folder is empty" },
});
