import { failed, scroll, settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-remove-failed",
  title: "Company mail: the host did not remove the account",
  page: "connections",
  covers: [],
  rules: [failed("kin.connections.remove")],
  steps: [
    openCompanyMail,
    tap('css=section[aria-label="Pause or remove"] button:text-is("Remove")'),
    tap('css=[role=alertdialog] button:text-is("Remove")'),
    scroll('css=section[aria-label="Pause or remove"] [role=alert]'),
  ],
});
