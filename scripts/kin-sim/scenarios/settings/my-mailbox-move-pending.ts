import { mailboxFixture } from "./connection-fixtures.ts";
import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-move-pending",
  title: "Your own mailbox: move pending",
  page: "connections",
  covers: ["web.your-own-mailbox.pending-4"],
  setup: mailboxFixture("active", [held("kin.connections.moveMailbox")]),
  steps: [
    tap("Make this the company's mailbox"),
    tap("Make it the company's"),
    scroll(
      'css=section[aria-label="Your own mail"] button:text-is("Make this the company\'s mailbox"):disabled',
    ),
  ],
  phone: "Settings → Your mailbox",
});
