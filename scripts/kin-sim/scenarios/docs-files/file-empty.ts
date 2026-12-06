import { folderRows } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.file-empty",
  title: "An empty folder offers upload and folder creation",
  covers: [
    "web.files.empty-2",
    "web.files.empty-kin-files-emptyfolder",
    "web.files.variant-canadd",
    "web.files.variant-canadd-2",
    "phone.files.folder-empty",
  ],
  open: { web: "files", phone: "Docs → Files" },
  rules: [folderRows([])],
  settle: { text: "Upload files or drop them here, or make a folder." },
});
