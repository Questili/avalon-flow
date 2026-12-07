import { hold } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

export default statementScene(
  "statement-reread-pending",
  "Read again waits for a statement recheck",
  "review",
  {
    covers: ["web.statement-cards.pending-read-again"],
    rules: [hold("statement-reread-hung", "kin.work.statementReread")],
    steps: [
      { do: "tap", target: "Read again" },
      { do: "wait", target: "busy:Read again" },
    ],
    settle: { text: "November bank statement" },
  },
);
