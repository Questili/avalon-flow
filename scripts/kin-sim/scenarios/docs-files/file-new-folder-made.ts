import { listFiles } from "./file-fixtures.ts";
import { button, scenario, tap, type } from "./support.ts";

const name = "Exhibit catalogues";

export default scenario({
  id: "docs-files.file-new-folder-made",
  title: "Creating a folder puts it in the list and offers Undo",
  covers: ["web.files.toast-success-kin-files-undo", "phone.files.many"],
  open: {
    web: "files",
    phone: "Docs → Files → Add → New folder → Exhibit catalogues → Make folder",
  },
  setup: async (sim) => {
    const file = (await listFiles(sim)).items.find((item) => item.name === name);
    if (file !== undefined) await sim.rpc("owner", "kin.files.trash", { ids: [file.id] });
  },
  steps: [
    tap(button("New folder")),
    type("role:textbox:Folder name", name),
    tap(button("Make folder")),
  ],
  settle: { text: "Made the folder " + name },
});
