import { settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-sign-in-confirm",
  title: "Company mail: confirm signing in again",
  page: "connections",
  covers: ["web.connection-page.offline-connection-auth-oauth-signinneeded"],
  steps: [openCompanyMail, tap("Sign in again")],
  text: "Sign in to accounts@ambermill.example again?",
});
