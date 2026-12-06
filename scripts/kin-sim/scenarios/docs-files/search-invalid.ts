import { type, failure, failureText, scenario } from "./support.ts";

const fault = "invalid";

export default scenario({
  id: "docs-files.search-invalid",
  title: "Work search read: invalid",
  covers: ["web.docs-list-search-hits.failed-kin-search-failed.invalid"],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type('css=[role="dialog"] input[type="search"]', "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
