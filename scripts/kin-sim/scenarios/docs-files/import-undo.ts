import { importCsv, importPhone, importWeb, resetImport } from "./import-fixtures.ts";
import { fixtureFile, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.import-undo",
  title: "Undo removes the row brought in by the invented CSV",
  covers: ["web.import-a-file.loading-undone-null"],
  open: {
    web: importWeb,
    phone: importPhone + " → choose Silverleaf clients.csv → Check → Import → Undo",
  },
  setup: resetImport,
  webProof: { file: fixtureFile },
  steps: [...importCsv, tap('css=main button:text-is("Undo this import"):visible')],
  settle: { text: "css=section[aria-label=Undone]" },
});
