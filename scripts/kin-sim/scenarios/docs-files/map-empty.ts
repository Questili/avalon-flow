import { emptyMapDocs, emptyTasks } from "./map-fixtures.ts";
import { button, scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.map-empty",
  title: "The map has no open tasks or documents",
  covers: ["web.docs-map.notice-kin-canvas-emptyopen", "web.docs-map.variant-body"],
  open: { web: "docs?view=map" },
  rules: [...emptyMapDocs, emptyTasks],
  steps: [tap(button("All open"))],
  settle: { text: "No open tasks or docs yet" },
});
