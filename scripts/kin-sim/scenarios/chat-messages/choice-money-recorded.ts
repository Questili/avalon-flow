import { choiceScene, decidedBy, picked } from "./choice-fixtures.ts";

const outcome = "The CAD 72.00 studio print payment is now in Receipts.";
export default choiceScene(
  "choice-money-recorded",
  "A confirmed receipt points to its Money list",
  {
    covers: ["web.chat-cards.variant-open-place-money"],
    state: {
      question: "Record the payment for the studio print run?",
      detail: null,
      options: [
        { optionId: "record", label: "Record it" },
        { optionId: "skip", label: "Leave it" },
      ],
      answer: picked("record"),
      decidedBy,
      outcome: {
        title: "Money recorded",
        text: outcome,
        open: { place: "money", list: "receipts" },
      },
    },
    closed: true,
    steps: [{ do: "wait", target: "link:Open" }],
    settle: { text: outcome },
  },
);
