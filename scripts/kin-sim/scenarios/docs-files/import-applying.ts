import { importCsv, importPhone, importWeb } from "./import-fixtures.ts";
import { fixtureFile, rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-applying",
  title: "Import in flight disables Back and Import",
  covers: [
    "web.import-a-file.pending-kin-import-back-2",
    "web.import-a-file.pending-kin-import-import",
  ],
  open: {
    web: importWeb,
    phone: importPhone + " → choose Silverleaf clients.csv → Check → Import",
  },
  rules: [rule("kin.import.apply", { kind: "hang" })],
  webProof: { file: fixtureFile },
  steps: importCsv,
  settle: { text: 'css=button:disabled:text-is("Import")' },
});
