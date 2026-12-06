import { mailboxFixture } from "./connection-fixtures.ts";
import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-move",
  title: "Your own mailbox: move",
  page: "connections",
  covers: ["web.your-own-mailbox.variant-canmove"],
  setup: mailboxFixture("active"),
  steps: [tap("Make this the company's mailbox")],
  text: "Make rhea@paper.example the company's mailbox?",
  phone: "Settings → Your mailbox",
});
