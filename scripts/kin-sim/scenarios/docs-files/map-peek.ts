import { scenario, tap } from "./support.ts";

export default scenario({
  id: "docs-files.map-peek",
  title: "The brief opens from its card on the Docs Map",
  covers: ["web.doc-page.variant-inpane"],
  open: { web: "docs?view=map" },
  steps: [tap("css=[data-canvas-card][data-key=D-10] button")],
  settle: { text: "css=main article h2" },
});
