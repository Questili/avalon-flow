import { failure, failureText, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.file-upload-refused",
  title: "Host refuses finishing an upload",
  covers: ["web.files.banner-error", "phone.files.problem"],
  open: { web: "files", phone: "Docs → Files → Add a file → select an invented text file" },
  rules: [failure("kin.files.upload", "refused")],
  steps: [type('css=input[type="file"]', "Exhibit notes.txt")],
  settle: { text: failureText("refused", "") },
});
