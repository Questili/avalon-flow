import { type, failure, failureText, scenario } from "./support.ts";

const fault = "busy";

export default scenario({
  id: "docs-files.search-busy",
  title: "Work search read: busy",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.busy"],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type('css=[role="dialog"] input[type="search"]', "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
