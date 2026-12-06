import { hang, scene, tap } from "./fixtures.ts";
import { financeCard, financeChat, phoneFinance, statement } from "./chat-fixtures.ts";

export default scene(
  "statement.undoing",
  "Statement: undo remains pending",
  financeChat,
  "Undo this statement",
  {
    setup: financeCard(
      {
        ...statement,
        state: {
          ...statement.state,
          status: "applied",
          recorded: 1,
          result: ["Recorded the Orbit Dental retainer payment."],
        },
      },
      hang("kin.work.statementUndo"),
    ),
    phone: phoneFinance,
    steps: [tap("Undo this statement")],
    covers: ["phone.chat.card.statement.undoing"],
  },
);
