import { chatError } from "./fixtures.ts";
import { statementName, statementScene } from "./statement-fixtures.ts";

const error = "That password did not open this statement.";
export default statementScene(
  "statement-password-refused",
  "Statement password was refused",
  "password",
  {
    covers: ["web.statement-cards.failed-asyncresult-isfailure-result"],
    rules: [
      chatError("statement-unlock-refused", "kin.work.statementUnlock", "not_allowed", error),
    ],
    steps: [
      { do: "type", target: `Password for ${statementName}`, value: "fictional-wrong-paper-key" },
      { do: "tap", target: "Open" },
    ],
    settle: { text: error },
  },
);
