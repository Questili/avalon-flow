import { paper, trashRows } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.trash-confirm",
  title: "Empty Trash asks before permanent deletion",
  covers: ["phone.files.trash-confirm"],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash → Empty Trash" },
  rules: [trashRows([paper(1, "Retired proofs.pdf")])],
  steps: [tap(button("Empty Trash"))],
  settle: { text: button("Delete for good") },
});
