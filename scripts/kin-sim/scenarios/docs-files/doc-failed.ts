import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-failed",
  title: "Document reading fails with Retry",
  covers: ["web.doc-page.notice-kin-docs-failed", "phone.doc.failed"],
  open: { web: "docs?doc=D-10", phone: "Docs → Lumen Grove booking app: brief" },
  rules: [failure("kin.docs.get", "busy", { key: "D-10" })],
  settle: { text: "Couldn't load this doc" },
});
