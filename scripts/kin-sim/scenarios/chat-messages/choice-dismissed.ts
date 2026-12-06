import { choiceScene, decidedBy } from "./choice-fixtures.ts";
import { at, web } from "./fixtures.ts";

export default choiceScene("choice-dismissed", "Dismissed question offers Undo", {
  covers: [...web("card", "choice.dismissed"), "web.chat-cards.variant-dismissed-undo-canact"],
  state: { dismissed: { ...decidedBy, at } },
  closed: true,
  settle: { text: "Dismissed" },
});
