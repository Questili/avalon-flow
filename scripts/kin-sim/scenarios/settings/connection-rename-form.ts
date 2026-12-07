import { scroll, settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-rename-form",
  title: "Company mail: choose a display name without changing the address",
  page: "connections",
  covers: [],
  steps: [openCompanyMail, tap("Name in Avalon Flow"), scroll('css=form input[type="text"]')],
});
