import { choiceOptions, choiceScene } from "./choice-fixtures.ts";
import { chatError, web } from "./fixtures.ts";

const message = "The print slot couldn't be reserved.";
export default choiceScene("choice-failed", "Question card when the chosen option fails", {
  covers: web("card", "choice.tap-failed"),
  rules: [chatError("choice-tap-failed", "kin.widgets.act", "not_allowed", message)],
  steps: [{ do: "tap", target: choiceOptions[0].label }],
  settle: { text: "Avalon Flow didn't take that answer. Tell your agent in the chat instead." },
});
