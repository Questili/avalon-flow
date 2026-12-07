import { hang, scene, tap } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.rereading",
  "Statement: reading again remains pending",
  financeChat,
  "Read again",
  {
    setup: financeCard(statement, hang("kin.work.statementReread")),
    phone: phoneFinance,
    steps: [tap("Read again")],
    covers: ["phone.chat.card.statement.rereading"],
  },
);
