import { failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.trash-busy",
  title: "Trash read: busy",
  covers: ["web.files.failed-kin-files-trashloadfailed.busy"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
