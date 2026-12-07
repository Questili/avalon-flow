import { folderRows, paper } from "./file-fixtures.ts";
import { scenario } from "./support.ts";

const one = {
  ...paper(1, "Silverleaf paper samples.pdf"),
  audience: "owners" as const,
  narrower: true as const,
  untrusted: true as const,
};

export default scenario({
  id: "docs-files.file-one",
  title: "One file from outside the company, kept to owners",
  covers: [
    "web.files.empty-2.one",
    "web.files.empty-kin-files-emptyfolder.one",
    "web.files.role-row-ownersonly",
    "web.files.badge-outline-kin-files-ownersonly",
    "web.files.variant-row-untrusted",
    "web.files.badge-warning-kin-files-fromoutside",
  ],
  open: { web: "files", phone: "Docs → Files" },
  rules: [folderRows([one])],
  settle: { text: one.name },
});
