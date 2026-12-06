import { phone } from "./fixtures.ts";
import { visualScene } from "./visual-fixtures.ts";

export default visualScene("visual-failed", "Visual when its attachment is missing", {
  covers: [
    "web.agent-visual.failed-const-failed-loaded-null-asseturl-tag-failure",
    ...phone("card.visual.failed-once"),
  ],
  settle: { text: "Couldn't load this visual." },
});
