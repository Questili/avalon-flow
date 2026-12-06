import { failed, scroll, settings, tap, type } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-note-failed",
  title: "Company mail: the note save failed",
  page: "connections",
  covers: [],
  rules: [failed("kin.connections.update")],
  steps: [
    openCompanyMail,
    tap("What is this account for?"),
    type("What it's for", "Paper catalogue invoice copies only."),
    tap("Save"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
