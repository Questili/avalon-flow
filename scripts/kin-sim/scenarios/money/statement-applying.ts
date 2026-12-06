import { hang, scene, tap } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.applying",
  "Statement: confirm remains pending",
  financeChat,
  "Confirm all 1",
  {
    setup: financeCard(statement, hang("kin.work.statementApply")),
    phone: phoneFinance,
    steps: [tap("Confirm all 1")],
    covers: ["phone.chat.card.statement.applying"],
  },
);
