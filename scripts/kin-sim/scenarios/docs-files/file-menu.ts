import { folderInRoot } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-menu",
  title: "Folder actions in Files",
  covers: ["web.files.menu"],
  open: { web: "files", phone: "Docs → Files → Company actions" },
  setup: async (sim) => {
    await folderInRoot(sim, "Company");
  },
  steps: [tap(button("More actions for Company"))],
  settle: { text: "role:menuitem:Rename" },
});
