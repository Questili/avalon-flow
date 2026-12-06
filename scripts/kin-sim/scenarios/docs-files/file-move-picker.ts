import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-picker",
  title: "Move picker shows destinations and disallows the current folder",
  covers: ["web.files.dialog-kin-files-pickercopytitle", "phone.file-move.ready"],
  open: { web: "files", phone: "Docs → Files → Company actions → Move to…" },
  steps: [tap(button("More actions for Company")), tap("role:menuitem:Move to…")],
  settle: { text: "It's already here." },
});
