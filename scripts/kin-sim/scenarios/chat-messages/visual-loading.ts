import { hold, phone } from "./fixtures.ts";
import { visualScene, visualTitle } from "./visual-fixtures.ts";

export default visualScene("visual-loading", "Visual while the signed URL is still loading", {
  covers: phone("card.visual.loading"),
  rules: [hold("visual-signing-pending", "assets.createUrl")],
  steps: [{ do: "wait", target: visualTitle }],
  settle: { text: "Loading…" },
});
