import { scroll, settings } from "./fixtures.ts";
import { mailboxFixture } from "./connection-fixtures.ts";

export default settings({
  name: "my-mailbox-lapsed",
  title: "Your own mailbox needs sign-in again",
  page: "connections",
  covers: [
    "web.your-own-mailbox.variant-lapsed",
    "web.your-own-mailbox.variant-lapsed-mailbox-preset-null",
  ],
  setup: mailboxFixture("needs_sign_in"),
  steps: [scroll('css=section[aria-label="Your own mail"] button:text-is("Sign in again")')],
  phone: "Settings → Your mailbox",
});
