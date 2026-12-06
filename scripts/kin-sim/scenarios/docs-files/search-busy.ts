import { type, failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.search-busy",
  title: "Work search read: busy",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.busy"],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [failure("kin.search", fault)],
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
