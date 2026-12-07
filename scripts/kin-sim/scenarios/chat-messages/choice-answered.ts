import { choiceScene, picked } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export default choiceScene("choice-answered", "Question answered with a link to the result", {
  covers: [
    ...web("card", "choice.answered", "choice.open-link"),
    "web.chat-cards.status-answered-null",
  ],
  state: {
    answer: picked("thursday"),
    outcome: {
      title: "Print job moved",
      text: "The afternoon slot is confirmed.",
      open: { place: "docs", list: "Proofs" },
    },
  },
  closed: true,
  settle: { text: "The afternoon slot is confirmed." },
});
