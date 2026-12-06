import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.history-current",
  title: "History identifies the current version and earlier versions",
  covers: [
    "web.doc-page.variant-view-current",
    "web.doc-page.badge-outline-current",
    "phone.doc-history.many",
  ],
  open: { web: docWeb + "&history=true", phone: docPhone + " → History" },
  setup: reviseBrief,
  settle: { text: "role:button:Compare with the latest" },
});
