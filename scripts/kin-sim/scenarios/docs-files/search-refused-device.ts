import { type, failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.search-refused-device",
  title: "Work search read: refused device",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.refused-device"],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [failure("kin.search", fault)],
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
