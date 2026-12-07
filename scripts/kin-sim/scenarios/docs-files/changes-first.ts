import { docPhone, docWeb, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-first",
  webStateProof: {
    kind: "ordinary-state",
    contrast: {
      route: docWeb + "&changes=2",
      setup: reviseBrief,
      ready: { target: "contains:Patients can opt in to email", scroll: true },
    },
  },
  title: "The first version has nothing earlier to compare",
  covers: ["web.doc-page.notice-kin-docs-firstversion", "phone.doc-changes.first-version"],
  open: { web: docWeb + "&changes=1", phone: docPhone + " → History → first version → Changes" },
  settle: { text: "This is the first version" },
});
