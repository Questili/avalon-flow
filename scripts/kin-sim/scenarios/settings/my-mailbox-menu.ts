import { mailboxFixture } from "./connection-fixtures.ts";
import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-menu",
  title: "Your own mailbox: menu",
  page: "connections",
  covers: ["web.your-own-mailbox.menu"],
  setup: mailboxFixture("active"),
  steps: [tap("Connect another mailbox"), scroll('css=[role=menuitem]:text-is("Google")')],
  phone: "Settings → Your mailbox",
});
