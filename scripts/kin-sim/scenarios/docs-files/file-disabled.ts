import { rule, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.file-disabled",
  title: "A Files link reaches a host with Files switched off",
  covers: [
    "web.files.older-server-kin-files-off-title",
    "web.files.notice-kin-files-off-title",
    "phone.files.off",
  ],
  open: { web: "files", phone: "Open a saved Files link" },
  rules: [
    rule("kin.files.list", { kind: "defect", message: "Unknown request tag: kin.files.list" }),
  ],
  settle: { text: "Files isn't on here" },
});
