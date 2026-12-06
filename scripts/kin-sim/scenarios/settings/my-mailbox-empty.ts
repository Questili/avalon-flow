import { scroll, settings } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-empty",
  title: "Your mailboxes: nothing connected yet",
  page: "connections",
  covers: ["phone.my-mailbox.none"],
  as: "teammate",
  steps: [scroll('css=section[aria-label="Your mailboxes"] p:has-text("Nothing is sent")')],
  phone: "Settings → Your mailbox",
});
