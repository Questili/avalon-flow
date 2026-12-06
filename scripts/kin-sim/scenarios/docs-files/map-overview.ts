import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.map-overview",
  title: "Docs Map groups real tasks and documents by project",
  covers: ["web.docs-map.variant-data-tasks"],
  open: { web: "docs?view=map" },
  settle: { text: "css=[data-canvas-card][data-key=D-10]" },
});
