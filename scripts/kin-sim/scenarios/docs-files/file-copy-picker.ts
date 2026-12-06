import { folderInRoot } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-copy-picker",
  title: "Copy picker can duplicate a folder in its current location",
  covers: ["web.files.dialog-kin-files-pickercopytitle"],
  open: { web: "files", phone: "Docs → Files → Company actions → Make a copy" },
  setup: async (sim) => {
    await folderInRoot(sim, "Company");
  },
  steps: [tap(button("More actions for Company")), tap("role:menuitem:Make a copy")],
  settle: { text: "role:heading:Copy to" },
});
