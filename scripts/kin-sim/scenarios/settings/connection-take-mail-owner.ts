import { settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-take-mail-owner",
  title: "Company mail: owner may make mailbox personal",
  page: "connections",
  covers: [
    "web.connection-page.variant-mail-canmove-takes-2",
    "phone.connection.move-mailbox",
    "phone.connection.can-move",
  ],
  phone: "Old connection link → accounts@ambermill.example → Make this my own mailbox",
  steps: [openCompanyMail, tap("Make it mine")],
  text: "Make accounts@ambermill.example your own mailbox?",
});
