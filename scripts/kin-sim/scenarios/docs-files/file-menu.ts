import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-menu",
  title: "Folder actions in Files",
  covers: ["web.files.menu"],
  open: { web: "files", phone: "Docs → Files → Company actions" },
  steps: [tap(button("More actions for Company"))],
  settle: { text: "role:menuitem:Rename" },
});
