import { scroll, settings, tap } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-note-edit",
  title: "Company mail: edit what the account is for",
  page: "connections",
  covers: ["web.connection-page.offline-connection-kind-builtin"],
  steps: [openCompanyMail, scroll("What it's for"), tap("What is this account for?")],
});
