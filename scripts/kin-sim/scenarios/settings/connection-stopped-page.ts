import { settings } from "./fixtures.ts";
import { companyMailState, openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-stopped-page",
  title: "Company mail: sign-in lapse stops agents",
  page: "connections",
  covers: [
    "web.connection-page.held-stopped",
    "web.connection-page.banner-error",
    "web.connection-page.banner-default",
    "web.connection-page.loading-waiting-null",
  ],
  setup: companyMailState("needs_sign_in", true),
  steps: [openCompanyMail],
  text: "Sign-in stopped working",
});
