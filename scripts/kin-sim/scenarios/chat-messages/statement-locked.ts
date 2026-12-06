import { web } from "./fixtures.ts";
import { statementLocked, statementScene } from "./statement-fixtures.ts";

export default statementScene("statement-locked", "Statement PDF needs its password", "password", {
  covers: web("card", "statement_password.shown", "statement_password.asks-password"),
  settle: { text: statementLocked },
});
