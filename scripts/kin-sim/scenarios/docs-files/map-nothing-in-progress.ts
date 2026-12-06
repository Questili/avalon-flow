import { emptyMapDocs, emptyTasks } from "./map-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.map-nothing-in-progress",
  title: "The map with no tasks in progress offers to show all open work",
  covers: ["web.docs-map.variant-data-tasks-data-view-doing"],
  open: { web: "docs?view=map" },
  rules: [...emptyMapDocs, emptyTasks],
  settle: { text: "Nothing is being worked on" },
});
