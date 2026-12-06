import { folderInRoot } from "./file-fixtures.ts";
import { button, scenario, tap, waitFor } from "./support.ts";

const name = "Printer proofs in review";

export default scenario({
  id: "docs-files.file-undo",
  title: "Undo a real move to Trash",
  covers: [],
  open: { web: "files", phone: "Docs → Files → Printer proofs in review → Move to Trash → Undo" },
  setup: async (sim) => {
    await folderInRoot(sim, name);
  },
  steps: [
    tap(button("More actions for " + name)),
    tap("role:menuitem:Move to Trash"),
    waitFor("Moved Printer proofs in review to Trash"),
    tap(button("Undo")),
    waitFor(name),
  ],
  settle: { text: "Undone" },
});
