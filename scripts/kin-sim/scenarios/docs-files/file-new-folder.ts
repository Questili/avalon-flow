import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-new-folder",
  title: "New folder name dialog",
  covers: ["web.files.older-server-making-folder-null", "phone.file-name.ready"],
  open: { web: "files", phone: "Docs → Files → Add → New folder" },
  steps: [tap(button("New folder"))],
  settle: { text: "role:heading:New folder" },
});
