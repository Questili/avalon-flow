import { settings } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-take-mail-coowner",
  title: "Company mail: co-owner cannot make it personal",
  page: "connections",
  covers: ["web.connection-page.variant-mail-canmove-takes"],
  as: "co-owner",
  steps: [openCompanyMail],
  text: "Only the owner can make a company mailbox their own. If this is your personal account, remove it here and connect it again under Your mailboxes.",
});
