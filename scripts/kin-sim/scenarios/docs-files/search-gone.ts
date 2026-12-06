import { type, failure, failureText, scenario } from "./support.ts";

const fault = "gone";

export default scenario({
  id: "docs-files.search-gone",
  title: "Work search read: gone",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.gone"],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type('css=[role="dialog"] input[type="search"]', "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
