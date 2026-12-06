import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.applied",
  "Statement applied, with permission to undo",
  financeChat,
  "Recorded the Orbit Dental retainer payment.",
  {
    setup: financeCard({
      ...statement,
      state: {
        ...statement.state,
        status: "applied",
        recorded: 1,
        result: ["Recorded the Orbit Dental retainer payment."],
      },
    }),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.applied"],
  },
);
