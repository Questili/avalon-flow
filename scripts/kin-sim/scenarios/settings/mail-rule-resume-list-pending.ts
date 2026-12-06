import { held, scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulesPage } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-resume-list-pending",
  title: "Mail rule list: resuming a paused rule has not answered",
  page: mailRulesPage,
  covers: ["web.mail-rules.pending-2"],
  setup: mailFixture({ state: "paused", extra: [held("kin.mailRules.resume")] }),
  steps: [
    tap("Paused · 1"),
    tap("Resume"),
    tap('css=[role=alertdialog] button:text-is("Resume")'),
    scroll('css=button:text-is("Resume"):disabled'),
  ],
});
