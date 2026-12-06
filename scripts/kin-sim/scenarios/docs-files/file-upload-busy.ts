import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.file-upload-busy",
  title: "Upload awaits the host claiming the file",
  covers: ["web.files.pending-kin-files-upload", "web.files.loading-2", "phone.files.busy"],
  open: { web: "files", phone: "Docs → Files → Add a file → select an invented text file" },
  rules: [rule("kin.files.upload", { kind: "hang" })],
  steps: [type('css=input[type="file"]', "Exhibit notes.txt")],
  settle: { text: "Uploading…" },
});
