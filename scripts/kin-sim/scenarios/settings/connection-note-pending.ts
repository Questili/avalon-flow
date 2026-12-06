import { held, settings, tap, type } from "./fixtures.ts";
import { openCompanyMail } from "./connection-fixtures.ts";

export default settings({
  name: "connection-note-pending",
  title: "Company mail: saving its note has not answered",
  page: "connections",
  covers: [],
  rules: [held("kin.connections.update")],
  steps: [
    openCompanyMail,
    tap("What is this account for?"),
    type("What it's for", "Paper catalogue invoice copies only."),
    tap("Save"),
  ],
  text: "Saving…",
});
