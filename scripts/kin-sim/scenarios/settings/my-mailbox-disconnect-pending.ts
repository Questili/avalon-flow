import { mailboxFixture } from "./connection-fixtures.ts";
import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-disconnect-pending",
  title: "Your own mailbox: disconnect pending",
  page: "connections",
  covers: ["web.your-own-mailbox.pending", "web.your-own-mailbox.pending-5"],
  setup: mailboxFixture("active", [held("kin.connections.mineRemove")]),
  steps: [
    tap('css=section[aria-label="Your own mail"] button:text-is("Disconnect")'),
    scroll('css=section[aria-label="Your own mail"] button:text-is("Disconnect"):disabled'),
  ],
  phone: "Settings → Your mailbox",
});
