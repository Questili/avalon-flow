import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.file-loading",
  title: "Files opens slowly",
  covers: ["web.files.loading", "phone.files.loading"],
  open: { web: "files", phone: "Docs → Files" },
  rules: [rule("kin.files.list", { kind: "delay", ms: 15_000 })],
  settle: { text: status("Files") },
});
