import { type, failure, failureText, scenario } from "./support.ts";

const fault = "refused";

export default scenario({
  id: "docs-files.search-refused",
  title: "Work search read: refused",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.refused"],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type("searchbox=Search tasks, clients, docs and money", "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
