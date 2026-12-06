import { folderInRoot } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-picker",
  title: "Move picker shows destinations and disallows the current folder",
  covers: ["web.files.dialog-kin-files-pickercopytitle", "phone.file-move.ready"],
  open: { web: "files", phone: "Docs → Files → Company actions → Move to…" },
  setup: async (sim) => {
    await folderInRoot(sim, "Company");
  },
  steps: [tap(button("More actions for Company")), tap("role:menuitem:Move to…")],
  settle: { text: "It's already here." },
});
