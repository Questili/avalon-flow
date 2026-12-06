import { choiceScene, decidedBy } from "./choice-fixtures.ts";
import { at, hold } from "./fixtures.ts";

const undo = "Undo dismiss and show the question again";
export default choiceScene("choice-undismiss-pending", "Undoing a dismiss while the host waits", {
  covers: ["web.chat-cards.pending-kin-choice-dismiss-copy-undo"],
  state: { dismissed: { ...decidedBy, at } },
  closed: true,
  rules: [hold("undo-dismiss-hung", "kin.widgets.act")],
  steps: [
    { do: "tap", target: undo },
    { do: "wait", target: `busy:${undo}` },
  ],
  settle: { text: "Dismissed" },
});
