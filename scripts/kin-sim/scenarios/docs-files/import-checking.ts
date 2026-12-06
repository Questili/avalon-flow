import { rule, scenario, chooseFile, fixtureFile } from "./support.ts";

export default scenario({
  id: "docs-files.import-checking",
  title: "Import reads a selected file and disables the chooser",
  covers: ["web.import-a-file.loading-busy-null", "web.import-a-file.pending-kin-import-choose"],
  open: { web: "clients?open=import", phone: "Clients → Import a file → choose an invented CSV" },
  rules: [rule("kin.import.check", { kind: "hang" })],
  webProof: { file: fixtureFile },
  steps: [chooseFile("choose one", "Silverleaf clients.csv")],
  settle: { text: "Reading the file…" },
});
