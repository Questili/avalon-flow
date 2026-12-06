import { failure, scenario, chooseFile, fixtureFile } from "./support.ts";

export default scenario({
  id: "docs-files.file-upload-refused",
  title: "Host becomes unavailable while finishing an upload",
  covers: ["web.files.banner-error", "phone.files.problem"],
  open: { web: "files", phone: "Docs → Files → Add a file → select an invented text file" },
  rules: [failure("kin.files.upload", "busy")],
  webProof: { file: fixtureFile },
  steps: [chooseFile("Upload", "Exhibit notes.txt")],
  settle: { text: "contains:Avalon Flow isn't answering right now." },
});
