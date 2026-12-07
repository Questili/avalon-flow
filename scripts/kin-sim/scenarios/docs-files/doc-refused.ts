import { failure, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.doc-refused",
  title: "Document access refused",
  covers: [
    "web.doc-page.failed-state-tag-refused",
    "web.doc-page.notice-kin-docs-unavailable",
    "phone.doc.unavailable",
  ],
  open: { web: "docs", phone: "Docs → Lumen Grove booking app: brief" },
  rules: [failure("kin.docs.get", "refused", { key: "D-10" })],
  steps: [tap("text:Lumen Grove booking app: brief")],
  settle: { text: "Only the owner or a co-owner can open Docs for you." },
});
