import { blocks } from "./ask-words-inline.ts";
import { choiceScene } from "./choice-fixtures.ts";
import { chatError } from "./fixtures.ts";

const problem = "Those press notes couldn't be saved. Try again.";
export default choiceScene(
  "ask-submit-failed",
  "A submitted ask keeps typed notes when the host refuses",
  {
    covers: ["web.chat-cards.failed-asyncresult-isfailure-result-2"],
    state: {
      question: "What should I send back to the printer?",
      blocks,
      addressedTo: { kind: "owner_level" },
    },
    rules: [chatError("press-note-submit-refused", "kin.widgets.act", "unavailable", problem)],
    steps: [
      {
        do: "type",
        target: "Notes for the printer",
        value: "Please make the blue match the signed copy.",
      },
      { do: "tap", target: "Use these notes" },
    ],
    settle: { text: problem },
  },
);
