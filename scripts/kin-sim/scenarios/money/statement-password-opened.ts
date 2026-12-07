import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, password, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.password-opened",
  "The statement opened; its review follows",
  financeChat,
  "Opened Cedar-December.pdf. Its review card follows.",
  {
    setup: financeCard([
      { ...password, state: { ...password.state, status: "opened" } },
      statement,
    ]),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.password-opened"],
  },
);
