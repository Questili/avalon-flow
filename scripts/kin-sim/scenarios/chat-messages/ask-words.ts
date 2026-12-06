import type { KinAskBlocks } from "@t3tools/contracts";
import { choiceScene } from "./choice-fixtures.ts";
import { hold, phone } from "./fixtures.ts";

const blocks = {
  v: 1,
  show: [],
  ask: [
    {
      type: "words",
      id: "notes",
      label: "What should the printer change?",
      fallback: "Reply with your correction.",
    },
  ],
  buttons: [{ id: "send-to-printer", label: "Reply in words", main: true, does: "submit" }],
} satisfies KinAskBlocks;

export default choiceScene("ask-words", "A written answer waiting for the host", {
  covers: [
    "web.ask-card-blocks.pending",
    "web.ask-card-blocks.pending-2",
    "web.ask-card-blocks.pending-kin-ask-words-copy-cancel",
    "web.ask-card-blocks.pending-kin-ask-words-copy-send",
    ...phone("card.ask-blocks.input-words", "card.ask-blocks.buttons-pending"),
  ],
  state: {
    question: "What should change on the press proof?",
    addressedTo: { kind: "owner_level" },
    blocks,
  },
  rules: [hold("ask-words-pending", "kin.widgets.act")],
  steps: [
    { do: "tap", target: "Reply in words" },
    {
      do: "type",
      target: "What should the printer change?",
      value: "Match the thin rule to the dark-blue logo.",
    },
    { do: "tap", target: "Send" },
  ],
  settle: { text: "What should change on the press proof?" },
});
