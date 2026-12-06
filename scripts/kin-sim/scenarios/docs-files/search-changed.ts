import { type, failure, failureText, scenario } from "./support.ts";

const fault = "changed";

export default scenario({
  id: "docs-files.search-changed",
  title: "Work search read: changed",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.changed"],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type('css=[role="dialog"] input[type="search"]', "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
