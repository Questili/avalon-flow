import { failure, failureText, scenario } from "./support.ts";

const fault = "changed";

export default scenario({
  id: "docs-files.trash-changed",
  title: "Trash read: changed",
  covers: ["web.files.failed-kin-files-trashloadfailed.changed"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
