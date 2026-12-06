import { hold } from "./fixtures.ts";
import { statementScene } from "./statement-fixtures.ts";

const action = "Forget the password";
export default statementScene(
  "statement-forget-pending",
  "Forgetting the saved statement password",
  "password",
  {
    covers: ["web.statement-cards.pending-kin-statement-copy-forgetpassword"],
    password: { status: "opened", remembered: "Mockup Press clearing account" },
    rules: [hold("statement-forget-hung", "kin.work.statementForgetPassword")],
    steps: [
      { do: "tap", target: action },
      { do: "wait", target: `busy:${action}` },
    ],
    settle: { text: action },
  },
);
