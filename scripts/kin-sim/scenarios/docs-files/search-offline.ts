import { type, failure, failureText, scenario } from "./support.ts";

const fault = "offline";

export default scenario({
  id: "docs-files.search-offline",
  title: "Work search read: offline",
  covers: [
    "web.docs-list-search-hits.failed-kin-search-failed.offline",
    "web.docs-list-search-hits.failed-state-failed",
  ],
  open: { web: "docs?open=search" },
  rules: [failure("kin.search", fault)],
  steps: [type('css=[role="dialog"] input[type="search"]', "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
