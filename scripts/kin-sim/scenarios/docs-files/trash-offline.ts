import { failure, failureText, scenario } from "./support.ts";

const fault = "offline";

export default scenario({
  id: "docs-files.trash-offline",
  title: "Trash read: offline",
  covers: [
    "web.files.failed-kin-files-trashloadfailed.offline",
    "web.files.failed-asyncresult-isfailure-result-listed-null",
    "web.files.variant-trash",
    "web.files.variant-trash-2",
    "phone.files.trash-failed",
  ],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  rules: [failure("kin.files.list", fault, { view: "trash" })],
  settle: { text: failureText(fault, "Couldn't open Trash") },
});
