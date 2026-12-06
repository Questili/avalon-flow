import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, moneyIn } from "./chat-fixtures.ts";

export default scene(
  "bank.reconciliation-superseded",
  "A newer bank check supersedes this result",
  financeChat,
  "A newer check is below.",
  {
    setup: financeCard([
      { ...moneyIn, state: { ...moneyIn.state, superseded: true } },
      {
        ...moneyIn,
        state: {
          ...moneyIn.state,
          title: "November money in against Cedar Mutual, checked again",
          text: "The revised check confirmed the same payment.",
        },
      },
    ]),
    phone: phoneFinance,
    covers: ["phone.chat.card.money-in.superseded"],
  },
);
