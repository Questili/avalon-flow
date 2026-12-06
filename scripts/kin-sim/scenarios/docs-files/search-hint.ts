import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.search-hint",
  title: "Work search explains what can be found",
  covers: ["phone.search.hint"],
  open: { web: "docs?open=search", phone: "Docs → Search" },
  settle: { text: "Search everything" },
});
