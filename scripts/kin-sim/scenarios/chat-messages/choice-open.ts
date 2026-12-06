import { choiceQuestion, choiceScene } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export default choiceScene("choice-open", "Question card with choices left open", {
  covers: web("card", "choice.shown", "choice.open"),
  settle: { text: choiceQuestion },
});
