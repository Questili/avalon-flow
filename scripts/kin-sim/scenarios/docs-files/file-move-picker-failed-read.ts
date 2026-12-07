import { listFiles } from "./file-fixtures.ts";
import { button, failure, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-picker-failed-read",
  title: "A destination read fails in the Move picker",
  covers: ["phone.file-move.folders-failed-busy"],
  open: { web: "files", phone: "Docs → Files → Clients actions → Move to… → Company" },
  setup: async (sim) => {
    const company = (await listFiles(sim)).items.find((item) => item.role === "company");
    if (company === undefined) throw new Error("The Company folder is absent");
    await sim.setRules([failure("kin.files.list", "busy", { folderId: company.id })]);
  },
  steps: [
    tap(button("More actions for Clients")),
    tap("role:menuitem:Move to…"),
    tap(button("Company")),
  ],
  settle: { text: "css=[role=dialog] li[role=status]" },
});
