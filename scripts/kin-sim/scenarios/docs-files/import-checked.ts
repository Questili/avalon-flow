import { checkCsv, importPhone, importWeb } from "./import-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-checked",
  title: "A checked CSV shows what will happen before Import",
  covers: ["phone.import.checked"],
  open: { web: importWeb, phone: importPhone + " → choose Silverleaf clients.csv → Check 1 row" },
  steps: checkCsv,
  settle: { text: "What will happen" },
});
