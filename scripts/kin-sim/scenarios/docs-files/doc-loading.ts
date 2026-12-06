import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.doc-loading",
  title: "Document opens slowly",
  covers: ["web.doc-page.loading", "phone.doc.loading"],
  open: {
    web: "docs?doc=D-10",
    phone: "Docs → Lumen Grove booking app: brief",
  },
  rules: [rule("kin.docs.get", { kind: "delay", ms: 15_000 }, { key: "D-10" })],
  settle: { text: status("Loading doc") },
});
