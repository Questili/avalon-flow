import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.undone",
  "Statement undone; it can be reviewed again",
  financeChat,
  "Undone: nothing from this statement is recorded. Confirm again when it's right.",
  {
    setup: financeCard({ ...statement, state: { ...statement.state, status: "undone" } }),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.undone"],
  },
);
