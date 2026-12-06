import { emptyMapDocs } from "./map-fixtures.ts";
import { rule, scenario, status } from "./support.ts";

export default scenario({
  id: "docs-files.map-loading",
  title: "The map waits before placing any cards",
  covers: ["web.docs-map.loading-kin-canvas-emptyopen"],
  open: { web: "docs?view=map" },
  rules: [...emptyMapDocs, rule("kin.work.list", { kind: "hang" }, { limit: 100 })],
  settle: { text: status("Loading the map") },
});
