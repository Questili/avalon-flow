import { importCsv, importPhone, importWeb, resetImport } from "./import-fixtures.ts";
import { fixtureFile, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-complete",
  title: "Import writes an invented customer and offers Undo",
  covers: ["web.import-a-file.loading-undone-null", "phone.import.applied"],
  open: {
    web: importWeb,
    phone: importPhone + " → choose Silverleaf clients.csv → Check → Import",
  },
  setup: resetImport,
  webProof: { file: fixtureFile },
  steps: importCsv,
  settle: { text: "role:heading:Imported" },
});
