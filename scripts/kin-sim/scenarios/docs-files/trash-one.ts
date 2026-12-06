import { listFiles, trashFixture } from "./file-fixtures.ts";
import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.trash-one",
  title: "One folder in Trash can be restored or deleted for good",
  covers: [
    "web.files.empty-canempty-items-length-0.one",
    "web.files.empty.one",
    "web.files.empty-kin-files-emptytrashview.one",
    "web.files.variant-body-trash",
    "web.files.variant-trash-3",
    "web.files.variant-intrash",
    "web.files.variant-intrash-actions-some-one-one-action-restore",
  ],
  open: { web: "files?view=trash", phone: "Docs → Files → Trash" },
  setup: async (sim) => {
    await trashFixture(sim, "Retired proofs");
    const trash = await listFiles(sim, { view: "trash" });
    const items = trash.items.filter((item) => item.name === "Retired proofs");
    await sim.setRules([
      rule("kin.files.list", { kind: "replace", value: { ...trash, items } }, { view: "trash" }),
    ]);
  },
  settle: { text: "Retired proofs" },
});
