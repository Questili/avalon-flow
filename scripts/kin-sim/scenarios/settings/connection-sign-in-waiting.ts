import { beginCompanySignIn, companySignInStarted } from "./connection-fixtures.ts";
import { settings } from "./fixtures.ts";

export default settings({
  name: "connection-sign-in-waiting",
  title: "Company mail: waiting for the sign-in window",
  page: "connections",
  covers: ["web.connection-page.loading-notfine-stopped-waiting-null"],
  rules: [companySignInStarted],
  steps: beginCompanySignIn,
  text: "Waiting for you to sign in…",
});
