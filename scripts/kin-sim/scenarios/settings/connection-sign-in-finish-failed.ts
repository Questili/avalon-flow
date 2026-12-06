import { beginCompanySignIn, companySignInStarted } from "./connection-fixtures.ts";
import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connection-sign-in-finish-failed",
  title: "Company mail: finishing sign-in failed",
  page: "connections",
  covers: ["web.connection-sign-in-window.banner-error-2"],
  rules: [companySignInStarted, failed("kin.connections.signInFinish")],
  steps: [
    ...beginCompanySignIn,
    type("Didn't come back?", "https://accounts.paper.example/return?code=demo&state=demo"),
    tap("Finish"),
  ],
  text: "Simulated KinChatError.",
});
