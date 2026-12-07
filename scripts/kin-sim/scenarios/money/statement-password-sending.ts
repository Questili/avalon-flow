import { financeCard, financeChat, password, phoneFinance } from "./chat-fixtures.ts";
import { hang, scene, tap, type, wait } from "./fixtures.ts";

export default scene(
  "statement.password-sending",
  "The statement's submitted password is still being checked",
  financeChat,
  "Password for Cedar-December.pdf",
  {
    setup: financeCard(password, hang("kin.work.statementUnlock")),
    phone: phoneFinance + " → type an invented statement password → Open",
    steps: [
      wait("Password for Cedar-December.pdf"),
      type("Password for Cedar-December.pdf", "invented-statement-password"),
      tap("Open"),
    ],
    covers: ["phone.chat.card.statement.password-sending"],
  },
);
