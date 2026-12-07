import { failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.trash-refused-device",
  title: "Trash read: refused device",
  covers: ["web.files.failed-kin-files-trashloadfailed.refused-device"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
