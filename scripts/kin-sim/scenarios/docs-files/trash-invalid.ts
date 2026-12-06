import { failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.trash-invalid",
  title: "Trash read: invalid",
  covers: ["web.files.failed-kin-files-trashloadfailed.invalid"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
