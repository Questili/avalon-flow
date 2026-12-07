import { phone } from "./fixtures.ts";
import { storedVisualScene, visualAssetTitle, visualHeading } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-inline-sensitive",
  "A private visual inside an agent reply",
  {
    covers: phone("message.visual-embed", "card.visual.sensitive"),
    embed: true,
    sensitive: true,
    steps: [{ do: "wait", target: `frame:${visualAssetTitle}`, value: visualHeading }],
    settle: { text: "Bring the signed proof to the counter first." },
  },
);
