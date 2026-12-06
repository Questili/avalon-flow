import { answer, settings, tap } from "./fixtures.ts";
import { mailFixture, mailRulePhone, mailRulesPage, openRule } from "./mail-fixtures.ts";

export default settings({
  name: "mail-rule-resume-dialog",
  title: "Mail rule: resume confirmation",
  page: mailRulesPage,
  covers: ["web.mail-rules.variant-actions-resume-2"],
  setup: mailFixture({
    state: "paused",
    extra: [answer("kin.mailRules.history", { entries: [] })],
  }),
  steps: [tap("Paused · 1"), openRule, tap("Resume")],
  phone: `${mailRulePhone} → Resume`,
  text: "Resume this mail rule?",
});
