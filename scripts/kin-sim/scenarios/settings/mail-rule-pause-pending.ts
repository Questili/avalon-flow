import { answer, held, scroll, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-pause-pending",
  title: "Mail rule: Pause is waiting for the host",
  page: mailRulesPage,
  covers: [
    "web.mail-rules.pending-9",
    "web.mail-rules.variant-actions-pause-2",
    "web.mail-rules.variant-actions-pause-actions-resume-actions-remove-2",
  ],
  setup: mailFixture({
    state: "on",
    extra: [held("kin.mailRules.pause"), answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [
    openRule,
    tap("Pause"),
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Pause"):disabled'),
  ],
  phone: mailRulePhone,
});
