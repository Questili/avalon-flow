import { rule, scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.file-search-loading",
  title: "Searching Files while the host is slow",
  covers: [
    "web.files.loading-found-hits-null",
    "web.files.loading-kin-files-searchnothing",
    "phone.files.searching",
  ],
  open: { web: "files", phone: "Docs → Files → Search files by name → type bookplate" },
  rules: [rule("kin.files.search", { kind: "hang" })],
  steps: [type("role:searchbox:Search files by name", "bookplate")],
  settle: { text: "css=main [role=status]:has(svg)" },
});
