import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-old-version",
  title: "Reading an old version with controls to open or restore it",
  covers: [
    "web.doc-reader.variant-old",
    "web.doc-reader.banner-warning-kin-docs-oldversion",
    "phone.doc.old-version",
    "phone.doc.restore-allowed",
  ],
  open: { web: docWeb + "&v=1", phone: docPhone + " → History → version 1 → Open" },
  setup: reviseBrief,
  settle: { text: "role:button:Restore this version" },
});
