import type { KinAskBlocks } from "@t3tools/contracts";
import { choiceScene, decidedBy } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

const question =
  "Do you still want the printer to leave three untrimmed cover proofs at the workshop reception before it closes on Friday afternoon?";
const blocks = {
  v: 1,
  show: [],
  ask: [],
  buttons: [{ id: "keep", label: "Keep them", main: true, does: "answer" }],
} satisfies KinAskBlocks;

export default choiceScene("choice-ended-question", "An expired question fits onto one line", {
  covers: web("card", "choice.ended-question-line"),
  state: {
    question,
    addressedTo: { kind: "owner_level" },
    blocks,
    outcome: {
      title: "Pickup window closed",
      text: "you didn't answer.",
      lapsed: { ...decidedBy, at },
    },
  },
  closed: true,
  settle: { text: "you didn't answer." },
});
