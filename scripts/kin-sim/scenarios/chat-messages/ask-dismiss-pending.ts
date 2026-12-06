import type { KinAskBlocks } from "@t3tools/contracts";
import { choiceScene } from "./choice-fixtures.ts";
import { hold } from "./fixtures.ts";

const question = "Do you want a second pass on the proof?";
const blocks = {
  v: 1,
  show: [{ type: "text", text: "The first proof is ready.", fallback: "The proof is ready." }],
  ask: [],
  buttons: [
    { id: "thursday", label: "Thursday afternoon", main: true, does: "answer" },
    { id: "friday", label: "Friday morning", does: "answer" },
  ],
} satisfies KinAskBlocks;

export default choiceScene("ask-dismiss-pending", "Dismissing a facts-only ask", {
  covers: [
    "web.ask-card-blocks.empty-ask-length-0",
    "web.chat-cards.pending-3",
    "web.chat-cards.variant-dismissible",
    "web.chat-cards.pending-kin-choice-dismiss-copy-dismiss",
  ],
  awaitsOwner: true,
  state: { question, blocks, addressedTo: { kind: "owner_level" } },
  rules: [hold("dismiss-ask-blocks-hung", "kin.widgets.act")],
  steps: [
    { do: "tap", target: "Dismiss this question without choosing" },
    { do: "wait", target: "rule:dismiss-ask-blocks-hung" },
  ],
  settle: { text: question },
});
