import { docPhone, docWeb } from "./doc-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-copy-link",
  title: "Copying a document link shows confirmation",
  covers: ["web.doc-page.toast-success-kin-docs-copied"],
  open: { web: docWeb, phone: docPhone + " → actions → Copy link" },
  webProof: {
    preparePage: (page) =>
      page.context().grantPermissions(["clipboard-write"], { origin: new URL(page.url()).origin }),
  },
  steps: [tap(button("Doc actions")), tap("role:menuitem:Copy link")],
  settle: { text: "Link copied" },
});
