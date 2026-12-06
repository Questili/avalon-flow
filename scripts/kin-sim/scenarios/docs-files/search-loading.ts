import { rule, scenario, status, type } from "./support.ts";

export default scenario({
  id: "docs-files.search-loading",
  title: "Work search waiting for the host",
  covers: ["web.docs-list-search-hits.loading"],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [rule("kin.search", { kind: "delay", ms: 15_000 })],
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "clinic")],
  settle: { text: status("Searching") },
});
