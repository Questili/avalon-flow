import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.file-search-empty",
  title: "A name search matches no files",
  covers: ["phone.files.search-nothing"],
  open: { web: "files", phone: "Docs → Files → Search files by name → type bookplate" },
  rules: [rule("kin.files.search", { kind: "replace", value: { hits: [] } })],
  steps: [type("role:searchbox:Search files by name", "bookplate")],
  settle: { text: "No files match that name." },
});
