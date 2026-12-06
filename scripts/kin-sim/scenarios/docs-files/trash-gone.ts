import { failure, failureText, scenario } from "./support.ts";

const fault = "gone";

export default scenario({
  id: "docs-files.trash-gone",
  title: "Trash read: gone",
  covers: ["web.files.failed-kin-files-trashloadfailed.gone"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
