import { phone } from "./fixtures.ts";
import { storedVisualScene, visualAssetTitle, visualHeading } from "./visual-fixtures.ts";

export default storedVisualScene("visual-full-screen", "The print visual opened full screen", {
  covers: [
    "web.agent-visual.dialog",
    "web.agent-visual.dialog-2",
    "web.agent-visual.variant-expanded-loaded-null",
    ...phone("card.visual.full-screen"),
  ],
  steps: [
    { do: "tap", target: "Open full screen" },
    { do: "wait", target: `frame:${visualAssetTitle}`, value: visualHeading },
  ],
  settle: { text: visualAssetTitle },
});
