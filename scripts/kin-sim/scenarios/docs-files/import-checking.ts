import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.import-checking",
  title: "Import reads a selected file and disables the chooser",
  covers: ["web.import-a-file.loading-busy-null", "web.import-a-file.pending-kin-import-choose"],
  open: { web: "clients?open=import", phone: "Clients → Import a file → choose an invented CSV" },
  rules: [rule("kin.import.check", { kind: "hang" })],
  steps: [type('css=input[type="file"]', "Silverleaf clients.csv")],
  settle: { text: "Reading the file…" },
});
