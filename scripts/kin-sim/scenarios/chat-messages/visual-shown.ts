import { phone, web } from "./fixtures.ts";
import { storedVisualScene, visualHeading, visualAssetTitle } from "./visual-fixtures.ts";

export default storedVisualScene("visual-shown", "Inline visual from a free scripted turn", {
  covers: [
    ...web("card", "visual.shown"),
    "web.agent-visual.variant-loaded-null",
    ...phone("card.visual.shown"),
  ],
  steps: [{ do: "wait", target: `frame:${visualAssetTitle}`, value: visualHeading }],
  settle: { text: visualAssetTitle },
});
