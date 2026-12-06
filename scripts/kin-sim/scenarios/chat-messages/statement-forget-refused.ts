import { chatError } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

const error = "The saved password could not be removed.";
export default statementScene(
  "statement-forget-refused",
  "The statement password was not forgotten",
  "password",
  {
    covers: ["web.statement-cards.failed-asyncresult-isfailure-result-2"],
    password: { status: "opened", remembered: "Mockup Press clearing account" },
    rules: [
      chatError(
        "forget-password-write-refused",
        "kin.work.statementForgetPassword",
        "unavailable",
        error,
      ),
    ],
    steps: [{ do: "tap", target: "Forget the password" }],
    settle: { text: error },
  },
);
