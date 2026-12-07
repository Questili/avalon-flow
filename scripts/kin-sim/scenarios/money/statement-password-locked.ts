import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, password } from "./chat-fixtures.ts";

export default scene(
  "statement.password-locked",
  "A statement asks for a password in a masked field",
  financeChat,
  "Cedar-December.pdf is password-protected. The password goes to Avalon Flow only.",
  {
    setup: financeCard(password),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.password-locked"],
  },
);
