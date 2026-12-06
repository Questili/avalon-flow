import { emptyMapDocs } from "./map-fixtures.ts";
import { failure, failureText, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.map-failed",
  title: "The map offers Retry when it cannot read any cards",
  covers: ["web.docs-map.failed-kin-canvas-loadfailed.offline"],
  open: { web: "docs?view=map" },
  rules: [...emptyMapDocs, failure("kin.work.list", "offline", { limit: 100 })],
  settle: { text: failureText("offline", "Couldn't load the map") },
});
