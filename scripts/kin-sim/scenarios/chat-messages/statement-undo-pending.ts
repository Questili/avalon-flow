import { hold } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

const action = "Undo this statement";
export default statementScene(
  "statement-undo-pending",
  "Undo on an applied statement is waiting",
  "review",
  {
    covers: ["web.statement-cards.pending-kin-statement-copy-undo"],
    bank: { status: "applied", result: ["One matching payment was recorded."] },
    rules: [hold("statement-undo-hung", "kin.work.statementUndo")],
    steps: [
      { do: "tap", target: action },
      { do: "wait", target: `busy:${action}` },
    ],
    settle: { text: "One matching payment was recorded." },
  },
);
