import { scenario, type } from "./support.ts";

export default scenario({
  id: "docs-files.search-hits",
  title: "Work search distinguishes Docs from other results",
  covers: ["web.docs-list-search-hits.badge-outline", "phone.search.hits"],
  open: { web: "docs?open=search", phone: "Docs → Search → type booking" },
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "booking")],
  settle: { text: "css=[role=dialog] ul[aria-label=Results] li" },
});
