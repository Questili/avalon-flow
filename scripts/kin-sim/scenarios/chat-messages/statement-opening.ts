import { hold } from "./fixtures.ts";
import { statementName, statementScene } from "./statement-fixtures.ts";

export default statementScene(
  "statement-opening",
  "Statement unlock request still in flight",
  "password",
  {
    covers: [
      "web.statement-cards.pending-3",
      "web.statement-cards.pending-open",
      "web.statement-cards.pending-kin-statement-copy-remember",
    ],
    rules: [hold("statement-unlock-pending", "kin.work.statementUnlock")],
    steps: [
      { do: "type", target: `Password for ${statementName}`, value: "fictional-paper-key" },
      { do: "tap", target: "Open" },
      { do: "wait", target: "busy:Open" },
    ],
    settle: { text: "Remember for this account" },
  },
);
