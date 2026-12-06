import { docPhone, docWeb } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-first",
  title: "The first version has nothing earlier to compare",
  covers: ["web.doc-page.notice-kin-docs-firstversion", "phone.doc-changes.first-version"],
  open: { web: docWeb + "&changes=1", phone: docPhone + " → History → first version → Changes" },
  settle: { text: "This is the first version" },
});
