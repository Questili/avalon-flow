import { hold } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

const action = "Confirm all 1";
export default statementScene(
  "statement-confirm-pending",
  "Statement confirmation is waiting",
  "review",
  {
    covers: ["web.statement-cards.pending", "web.statement-cards.variant-open"],
    rules: [hold("statement-confirm-hung", "kin.work.statementApply")],
    steps: [
      { do: "tap", target: action },
      { do: "wait", target: `busy:${action}` },
    ],
    settle: { text: "November bank statement" },
  },
);
