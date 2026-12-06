import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-rename",
  title: "Rename opens with the existing folder name",
  covers: ["phone.file-name.ready"],
  open: { web: "files", phone: "Docs → Files → Company actions → Rename" },
  steps: [tap(button("More actions for Company")), tap("role:menuitem:Rename")],
  settle: { text: "role:heading:Rename" },
});
