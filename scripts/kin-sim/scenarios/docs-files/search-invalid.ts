import { type, failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.search-invalid",
  title: "Work search read: invalid",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.invalid"],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [failure("kin.search", fault)],
  steps: [type("searchbox=Search tasks, clients, docs and money", "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
