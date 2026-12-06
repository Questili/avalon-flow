import { held, scroll, settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-mail-pause-pending",
  title: "Company mail: pause keeps permissions and end actions disabled",
  page: "connections",
  covers: [
    "web.connection-page.pending-5",
    "web.connection-page.pending-6",
    "web.connection-page.pending-11",
    "web.connection-page.pending-12",
  ],
  rules: [held("kin.connections.update")],
  steps: [
    openCompanyMail,
    tap("Pause"),
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Make it mine"):disabled'),
  ],
});
