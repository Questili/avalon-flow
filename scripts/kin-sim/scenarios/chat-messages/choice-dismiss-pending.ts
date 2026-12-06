import { choiceQuestion, choiceScene } from "./choice-fixtures.ts";
import { hold } from "./fixtures.ts";

const target = "Dismiss this question without choosing";
export default choiceScene("choice-dismiss-pending", "Dismissing a question while the host waits", {
  covers: [
    "web.chat-cards.variant-dismissible-2",
    "web.chat-cards.pending-kin-choice-dismiss-copy-dismiss-2",
  ],
  awaitsOwner: true,
  rules: [hold("question-dismiss-pending", "kin.widgets.act")],
  steps: [
    { do: "tap", target },
    { do: "wait", target: `busy:${target}` },
  ],
  settle: { text: choiceQuestion },
});
