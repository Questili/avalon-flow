import { hold } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

const action = "Undo the 1 row recorded before";
export default statementScene(
  "statement-partial-undo-pending",
  "Undo only the row recorded earlier",
  "review",
  {
    covers: ["web.statement-cards.pending-2"],
    bank: { recordedHere: 1 },
    rules: [hold("statement-partial-undo-hung", "kin.work.statementUndo")],
    steps: [
      { do: "tap", target: action },
      { do: "wait", target: `busy:${action}` },
    ],
    settle: { text: action },
  },
);
