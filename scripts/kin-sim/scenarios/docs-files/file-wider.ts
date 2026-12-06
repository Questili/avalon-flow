import { folderInRoot } from "./file-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

const name = "Owners’ galley notes";

export default scenario({
  id: "docs-files.file-wider",
  title: "Moving an owners-only folder asks who may see it",
  covers: ["web.files.dialog-kin-files-widertitle", "phone.file-move.wider"],
  open: {
    web: "files",
    phone: "Docs → Files → Owners’ galley notes actions → Move to… → Company → Move here",
  },
  setup: async (sim) => {
    const { id } = await folderInRoot(sim, name);
    await sim.rpc("owner", "kin.files.setAudience", { id, audience: "owners" });
  },
  steps: [
    tap(button("More actions for " + name)),
    tap("menuitem=Move to…"),
    tap(button("Company")),
    tap(button("Move here")),
  ],
  settle: { text: "More people would see this" },
});
