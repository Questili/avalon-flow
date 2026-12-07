import { scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.list-search-hits",
  title: "Search finds the clinic brief and matching passages",
  covers: ["web.docs-list-search-hits.many-searching-found-hits-null-found-hits-length-0"],
  open: { web: "docs", phone: "Home → Docs → Search docs → type booking" },
  steps: [type("role:searchbox:Search docs", "booking")],
  settle: { text: "Where it says so" },
});
