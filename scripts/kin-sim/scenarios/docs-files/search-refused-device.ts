import { type, failure, failureText, scenario } from "./support.ts";

const fault = "refused-device";

export default scenario({
  id: "docs-files.search-refused-device",
  title: "Work search read: refused device",
  covers: [],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [failure("kin.search", fault)],
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "clinic")],
  settle: { text: failureText(fault, "Couldn't search") },
});
