import { beginCompanySignIn, companySignInStarted } from "./connection-fixtures.ts";
import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connection-sign-in-finish-pending",
  title: "Company mail: finishing with the pasted address is pending",
  page: "connections",
  covers: ["web.connection-sign-in-window.pending-2"],
  rules: [companySignInStarted, held("kin.connections.signInFinish")],
  steps: [
    ...beginCompanySignIn,
    type("Didn't come back?", "https://accounts.paper.example/return?code=demo&state=demo"),
    tap("Finish"),
    scroll('css=button[aria-busy=true]:text-is("Finish")'),
  ],
});
