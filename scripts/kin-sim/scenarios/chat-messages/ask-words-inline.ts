import type { KinAskBlocks } from "@t3tools/contracts";
import { choiceScene } from "./choice-fixtures.ts";

const field = "Notes for the printer";
export const blocks = {
  v: 1,
  show: [],
  ask: [
    {
      type: "value",
      id: "copies",
      label: "Copies to keep",
      value: "3",
      fallback: "Keep three copies.",
    },
    { type: "words", id: "notes", label: field, fallback: "Tell me what to change." },
  ],
  buttons: [{ id: "send", label: "Use these notes", main: true, does: "submit" }],
} satisfies KinAskBlocks;

export default choiceScene("ask-words-inline", "A multiline input sits beside the fixed count", {
  covers: ["web.ask-card-blocks.variant-input-kind-words"],
  state: {
    question: "What should I send back to the printer?",
    blocks,
    addressedTo: { kind: "owner_level" },
  },
  steps: [
    {
      do: "type",
      target: field,
      value: "Keep page one untrimmed.\nMatch the blue to the control copy.",
    },
  ],
  settle: { text: field },
});
