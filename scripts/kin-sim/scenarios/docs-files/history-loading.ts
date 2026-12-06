import { docPhone, docWeb } from "./doc-fixtures.ts";
import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.history-loading",
  title: "Document history waits for the versions",
  covers: [
    "web.doc-page.loading-state-loading",
    "web.doc-page.loading-3",
    "web.doc-page.loading-kin-docs-historyfailed",
    "phone.doc-history.loading",
  ],
  open: { web: docWeb + "&history=true", phone: docPhone + " → History" },
  rules: [rule("kin.docs.history", { kind: "delay", ms: 15_000 })],
  settle: { text: status("Loading history") },
});
