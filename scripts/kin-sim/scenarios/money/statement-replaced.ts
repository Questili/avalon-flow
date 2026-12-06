import { scene } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.replaced",
  "Statement was re-read; a newer card replaces this one",
  financeChat,
  "Avalon Flow read this statement again: its newer card replaces this one.",
  {
    setup: financeCard([
      { ...statement, state: { ...statement.state, status: "replaced" } },
      {
        ...statement,
        state: {
          ...statement.state,
          title: "Cedar Mutual ••4816, December statement (re-read)",
          text: "Here is the revised review.",
        },
      },
    ]),
    phone: phoneFinance,
    covers: ["phone.chat.card.statement.replaced"],
  },
);
