import { exportButton, exportTitle, storedVisualScene } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-download-rejected",
  "A plain-text file labelled SVG is rejected",
  {
    covers: [
      "web.agent-visual.toast-error-kin-card-copy-savefilefailed",
      "web.kin-chat.card.visual.unsafe-svg",
    ],
    invalidExport: true,
    steps: [{ do: "tap", target: `frame:${exportTitle}`, value: exportButton }],
    settle: { text: "Couldn't save this file" },
  },
);
