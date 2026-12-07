import { listFiles } from "./file-fixtures.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-picker-loading",
  title: "The move picker waits for a selected destination to open",
  covers: [
    "web.files.loading-listed-null",
    "web.files.loading-kin-files-pickerempty",
    "phone.file-move.loading",
  ],
  open: { web: "files", phone: "Docs → Files → Clients actions → Move to… → Company" },
  setup: async (sim) => {
    const company = (await listFiles(sim)).items.find((item) => item.role === "company");
    if (company === undefined) throw new Error("The Company folder is absent");
    await sim.setRules([rule("kin.files.list", { kind: "hang" }, { folderId: company.id })]);
  },
  steps: [
    tap(button("More actions for Clients")),
    tap("role:menuitem:Move to…"),
    tap(button("Company")),
  ],
  settle: { text: "css=[role=dialog] li[role=status]" },
});
