import { choiceScene, decidedBy } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default choiceScene("choice-expired", "Question whose deadline passed without an answer", {
  covers: web("card", "choice.expired"),
  state: {
    outcome: {
      title: "Print slot lapsed",
      text: "No booking was made.",
      lapsed: { ...decidedBy, at },
    },
  },
  closed: true,
  settle: { text: "didn't answer." },
});
