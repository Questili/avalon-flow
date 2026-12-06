import { pauseDocsRows } from "./doc-fixtures.ts";
import { failure, scenario } from "./support.ts";

export default scenario({
  id: "docs-files.map-partial",
  title: "A partial map holds its document cards when tasks fail",
  covers: ["web.docs-map.failed-data-failed"],
  open: { web: "docs?view=map" },
  rules: [pauseDocsRows, failure("kin.work.list", "busy", { limit: 100 })],
  settle: { text: "Some tasks didn't load" },
});
