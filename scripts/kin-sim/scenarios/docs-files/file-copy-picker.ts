import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-copy-picker",
  title: "Copy picker can duplicate a folder in its current location",
  covers: ["web.files.dialog-kin-files-pickercopytitle"],
  open: { web: "files", phone: "Docs → Files → Company actions → Make a copy" },
  steps: [tap(button("More actions for Company")), tap("menuitem=Make a copy")],
  settle: { text: "heading=Copy to" },
});
