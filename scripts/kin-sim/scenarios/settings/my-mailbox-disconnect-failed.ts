import { mailboxFixture } from "./connection-fixtures.ts";
import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-disconnect-failed",
  title: "Your own mailbox: disconnect failed and address stays listed",
  page: "connections",
  covers: [],
  setup: mailboxFixture("active", [failed("kin.connections.mineRemove")]),
  steps: [
    tap('css=section[aria-label="Your own mail"] button:text-is("Disconnect")'),
    scroll('css=section[aria-label="Your own mail"] [role=alert]'),
  ],
  phone: "Settings → Your mailbox → Disconnect",
});
