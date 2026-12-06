import { chatFailure, scroll, settings } from "./fixtures.ts";
import { beginCompanySignIn } from "./connection-fixtures.ts";

export default settings({
  name: "connection-sign-in-start-failed",
  title: "Company mail: the sign-in window could not start",
  page: "connections",
  covers: [],
  rules: [
    chatFailure(
      "kin.connections.signInStart",
      "unavailable",
      "The mailbox sign-in service is temporarily unavailable.",
    ),
  ],
  steps: [...beginCompanySignIn, scroll('css=section[aria-label="Account"] [role=alert]')],
});
