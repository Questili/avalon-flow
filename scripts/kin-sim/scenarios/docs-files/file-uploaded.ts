import { folderInRoot, listFiles } from "./file-fixtures.ts";
import { scenario, tap, chooseFile, waitFor, fixtureFile } from "./support.ts";

const name = "Exhibit notes.txt";
const shelf = "Exhibit upload workspace";

export default scenario({
  id: "docs-files.file-uploaded",
  title: "A real text upload completes with Undo",
  covers: ["web.files.toast-success-kin-files-undo", "web.files.variant-last"],
  open: { web: "files", phone: "Docs → Files → Exhibit upload workspace → Add a file" },
  setup: async (sim) => {
    const folder = await folderInRoot(sim, shelf);
    const existing = (await listFiles(sim, { folderId: folder.id })).items.find(
      (item) => item.name === name,
    );
    if (existing !== undefined) await sim.rpc("owner", "kin.files.trash", { ids: [existing.id] });
  },
  webProof: { file: fixtureFile },
  steps: [tap(shelf), chooseFile("Upload", name), waitFor(name)],
  settle: { text: "Uploaded Exhibit notes.txt" },
});
