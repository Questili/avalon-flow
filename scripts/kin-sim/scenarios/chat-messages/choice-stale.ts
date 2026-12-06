import { choiceOptions, choiceScene } from "./choice-fixtures.ts";
import { chatError, web } from "./fixtures.ts";

export default choiceScene("choice-stale", "The host would not act on a card that changed", {
  covers: [...web("card", "choice.stale-changed")],
  rules: [
    chatError(
      "choice-revision-changed",
      "kin.widgets.act",
      "widget_changed",
      "This card changed; this tap took no action.",
    ),
  ],
  steps: [{ do: "tap", target: choiceOptions[0].label }],
  settle: { text: "This question is already settled." },
});
