import type { KinAskBlocks } from "@t3tools/contracts";
import { choiceScene } from "./choice-fixtures.ts";
import { phone, web } from "./fixtures.ts";

const blocks = {
  v: 1,
  show: [
    { type: "text", text: "Press collection", heading: true, fallback: "Press collection" },
    {
      type: "figure",
      name: "Proofs ready",
      label: "Sets ready for review",
      value: "12",
      fallback: "12 sets are ready",
    },
    {
      type: "table",
      rows: [{ label: "Pickup window", value: "Thursday 3:30 pm", was: "Wednesday 1 pm" }],
      fallback: "The pickup window has moved to Thursday.",
    },
    { type: "paper-stock-swatch", fallback: "The cream stock is no longer offered." },
  ],
  ask: [
    {
      type: "value",
      id: "copies",
      label: "Number of copies",
      value: "12",
      format: "number",
      fallback: "Tell the studio how many copies to make.",
    },
    {
      type: "confirmation-markup",
      fallback: "If the count changes, send the corrected press sheet in the chat.",
    },
  ],
  buttons: [{ id: "confirm", label: "Confirm copies", main: true, does: "submit" }],
} satisfies KinAskBlocks;

export default choiceScene(
  "ask-facts",
  "Question with facts, a table, a value input and fallback copy",
  {
    as: "co-owner",
    covers: [
      ...web("card", "choice.blocks"),
      "web.chat-cards.variant-blocks-null",
      "web.ask-card-blocks.variant-block-heading",
      "web.ask-card-blocks.variant-input-kind-fallback",
      ...phone(
        "card.ask-blocks.for-owner-level",
        "card.ask-blocks.show-text",
        "card.ask-blocks.show-figure",
        "card.ask-blocks.show-table",
        "card.ask-blocks.show-fallback",
        "card.ask-blocks.input-value",
        "card.ask-blocks.input-fallback",
      ),
    ],
    state: {
      question: "How many proofs should we collect?",
      addressedTo: { kind: "owner_level" },
      blocks,
    },
    settle: { text: "Confirm copies" },
  },
);
