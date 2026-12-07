import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.review",
  "Statement review with three sections",
  financeChat,
  "Cedar Mutual ••4816, December statement",
  {
    setup: financeCard(statement),
    phone: phoneFinance,
    covers: [
      "phone.chat.card.statement.open",
      "phone.chat.card.statement.matched-rows",
      "phone.chat.card.statement.choose-rows",
      "phone.chat.card.statement.unmatched-rows",
    ],
  },
);
