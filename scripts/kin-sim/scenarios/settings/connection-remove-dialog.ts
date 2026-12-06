import { settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-remove-dialog",
  title: "Company mail: remove account confirmation",
  page: "connections",
  covers: [],
  steps: [
    openCompanyMail,
    tap('css=section[aria-label="Pause or remove"] button:text-is("Remove")'),
  ],
  text: "Remove accounts@ambermill.example?",
});
