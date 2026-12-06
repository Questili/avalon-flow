import { phone } from "./fixtures.ts";
import { visualScene } from "./visual-fixtures.ts";

export default visualScene("visual-gone", "Visual still unavailable after retry", {
  covers: ["web.agent-visual.failed-retryfailed", ...phone("card.visual.gone")],
  steps: [{ do: "tap", target: "Try again" }],
  settle: { text: "This visual is no longer available." },
});
