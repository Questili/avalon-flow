import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, password } from "./chat-fixtures.ts";

export default scene(
  "statement.password-wrong",
  "The statement rejects the password",
  financeChat,
  "That password didn't open it. Check it and send it again.",
  {
    setup: financeCard({ ...password, state: { ...password.state, status: "wrong" } }),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.password-wrong"],
  },
);
