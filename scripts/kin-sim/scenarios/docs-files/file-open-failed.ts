import { folderRows, paper } from "./file-fixtures.ts";
import { failure, failureText, scenario, tap } from "./support.ts";

const one = paper(1, "Silverleaf paper samples.pdf");

export default scenario({
  id: "docs-files.file-open-failed",
  title: "File download is refused after the folder loads",
  covers: ["web.files.failed-asyncresult-isfailure-answer-squashatomcommandfailure"],
  open: { web: "files", phone: "Docs → Files → Silverleaf paper samples.pdf" },
  rules: [folderRows([one]), failure("kin.files.get", "gone")],
  steps: [tap(one.name)],
  settle: { text: failureText("gone", "") },
});
