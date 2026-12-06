import { scenario, chooseFile, fixtureFile } from "./support.ts";

export default scenario({
  id: "docs-files.import-columns",
  title: "A real invented CSV is mapped before any rows are imported",
  covers: ["web.import-a-file.variant-column-note-target-client-kind-named-kin-import-kind"],
  open: { web: "clients?open=import", phone: "Clients → Import a file → choose an invented CSV" },
  webProof: { file: fixtureFile },
  steps: [chooseFile("choose one", "Silverleaf clients.csv")],
  settle: { text: "Prospect, Lead → prospect; anything else → client" },
});
