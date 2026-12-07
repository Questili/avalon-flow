import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.map-overview",
  webStateProof: {
    kind: "ordinary-state",
    contrast: {
      route: "docs",
      ready: { target: "text:Lumen Grove booking app: brief", scroll: true },
    },
  },
  title: "Docs Map groups real documents by project",
  covers: [
    "web.docs-map.variant-data-tasks",
    "web.docs-map.variant-body",
    "web.docs-map-canvas.variant-detail-titles",
  ],
  open: { web: "docs?view=map" },
  settle: { text: "css=[data-canvas-card][data-key=D-10]" },
});
