import { answer, held, scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-resume-pending",
  title: "Mail rule: Resume is waiting for the host",
  page: mailRulesPage,
  covers: ["web.mail-rules.pending-10"],
  setup: mailFixture({
    state: "paused",
    extra: [held("kin.mailRules.resume"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [
    tap("Paused · 1"),
    openRule,
    tap("Resume"),
    tap('css=[role=alertdialog] button:text-is("Resume")'),
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Resume"):disabled'),
  ],
  phone: mailRulePhone,
});
