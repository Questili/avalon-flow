import { settings } from "./fixtures.ts";
import { companyMailState, openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-mail-prereconnect",
  title: "Company mail: lapsed sign-in can be restarted",
  page: "connections",
  covers: ["web.connection-page.loading-signinneeded-waiting-null"],
  setup: companyMailState("needs_sign_in", true),
  steps: [openCompanyMail],
  text: "Sign-in stopped working",
});
