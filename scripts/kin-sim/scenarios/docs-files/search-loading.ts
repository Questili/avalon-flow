import { awaitRule } from "../dev-host/fixtures.ts";
import { rule, scenario, status, type } from "./support.ts";

const slowSearch = rule("kin.search", { kind: "delay", ms: 15_000 });

export default scenario({
  id: "docs-files.search-loading",
  title: "Work search waiting for the host",
  covers: ["web.docs-list-search-hits.loading"],
  open: { web: "docs?open=search", phone: "Docs → Search → type clinic" },
  rules: [slowSearch],
  webProof: { afterSteps: awaitRule(slowSearch) },
  steps: [type("role:searchbox:Search tasks, clients, docs and money", "clinic")],
  settle: { text: status("Searching") },
});
