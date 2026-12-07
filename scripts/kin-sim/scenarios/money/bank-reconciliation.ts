import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, moneyIn } from "./chat-fixtures.ts";

export default scene(
  "bank.reconciliation",
  "Money in checked against the bank",
  financeChat,
  "November money in against Cedar Mutual",
  {
    setup: financeCard(moneyIn),
    phone: phoneFinance,
    covers: ["web.kin-chat.card.money_in_check.shown", "phone.chat.card.money-in.shown"],
  },
);
