import { mailboxFixture } from "./connection-fixtures.ts";
import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-sign-in-pending",
  title: "Your own mailbox: sign in pending",
  page: "connections",
  covers: ["web.your-own-mailbox.pending-3"],
  setup: mailboxFixture("needs_sign_in", [held("kin.connections.mineSignInStart")]),
  steps: [
    tap('css=section[aria-label="Your own mail"] button:text-is("Sign in again")'),
    scroll('css=section[aria-label="Your own mail"] button:text-is("Sign in again"):disabled'),
  ],
  phone: "Settings → Your mailbox",
});
