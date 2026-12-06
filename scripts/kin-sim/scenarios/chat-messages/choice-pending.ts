import { choiceOptions, choiceQuestion, choiceScene } from "./choice-fixtures.ts";
import { hold, web } from "./fixtures.ts";

export default choiceScene("choice-pending", "Question card while its first tap is pending", {
  covers: [...web("card", "choice.tap-pending"), "web.chat-cards.pending-2"],
  rules: [hold("choice-tap-pending", "kin.widgets.act")],
  steps: [
    { do: "tap", target: choiceOptions[0].label },
    { do: "wait", target: `busy:${choiceOptions[0].label}` },
  ],
  settle: { text: choiceQuestion },
});
