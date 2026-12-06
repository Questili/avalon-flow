import { storedVisualScene, visualAssetTitle, visualLink } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-open-link",
  "A visual asks before opening a browser link",
  {
    covers: ["web.agent-visual.dialog-kin-visual-hosts-openlink"],
    steps: [{ do: "tap", target: `frame:${visualAssetTitle}`, value: visualLink }],
    settle: { text: "Open this link?" },
  },
);
