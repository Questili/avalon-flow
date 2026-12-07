import { folderInRoot } from "./file-fixtures.ts";
import { button, rule, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.file-move-pending",
  title: "Pending move disables the picker's Cancel and Move here buttons",
  covers: ["web.files.pending-kin-files-cancel", "web.files.pending"],
  open: { web: "files", phone: "Docs → Files → Clients actions → Move to… → Company → Move here" },
  rules: [rule("kin.files.move", { kind: "hang" })],
  setup: async (sim) => {
    await folderInRoot(sim, "Clients");
    await folderInRoot(sim, "Company");
  },
  steps: [
    tap(button("More actions for Clients")),
    tap("role:menuitem:Move to…"),
    tap(button("Company")),
    tap(button("Move here")),
  ],
  settle: { text: 'css=[role=dialog] button:disabled:text-is("Cancel")' },
});
