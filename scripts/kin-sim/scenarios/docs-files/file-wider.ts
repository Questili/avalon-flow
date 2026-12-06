import { folderInRoot, listFiles } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

const shelf = "Private plate room";
const name = "Galley notes";

export default scenario({
  id: "docs-files.file-wider",
  title: "Moving an owners-only folder asks who may see it",
  covers: ["web.files.dialog-kin-files-widertitle", "phone.file-move.wider"],
  open: {
    web: "files",
    phone:
      "Docs → Files → Private plate room → Galley notes actions → Move to… → Up one folder → Company → Move here",
  },
  setup: async (sim) => {
    await folderInRoot(sim, "Company");
    const { id } = await folderInRoot(sim, shelf);
    await sim.rpc("owner", "kin.files.setAudience", { id, audience: "owners" });
    if (!(await listFiles(sim, { folderId: id })).items.some((item) => item.name === name)) {
      await sim.rpc("owner", "kin.files.makeFolder", { parentId: id, name });
    }
  },
  steps: [
    tap(`css=button[aria-label^="${shelf},"]`),
    tap(button("More actions for " + name)),
    tap("role:menuitem:Move to…"),
    tap(button("Up one folder")),
    tap(button("Company")),
    tap(button("Move here")),
  ],
  settle: { text: "More people would see this" },
});
