import { scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.import-columns",
  title: "A real invented CSV is mapped before any rows are imported",
  covers: ["web.import-a-file.variant-column-note-target-client-kind-named-kin-import-kind"],
  open: { web: "clients?open=import", phone: "Clients → Import a file → choose an invented CSV" },
  steps: [type('css=input[type="file"]', "Silverleaf clients.csv")],
  settle: { text: "Avalon Flow matched your columns by their names. Change any that are wrong." },
});
